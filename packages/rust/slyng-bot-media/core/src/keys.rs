//! The cryptography of encrypted calls, the same as in `packages/ts/call-keys`.
//!
//! Everyone makes a key pair when they join, for that call only. Each person's
//! sound and picture use a random key of their own, sent to everyone else sealed
//! so that only the two of them can open it.

use std::collections::HashMap;

use aws_lc_rs::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use aws_lc_rs::agreement::{self, UnparsedPublicKey, ECDH_P256};
use aws_lc_rs::digest::{digest, SHA256, SHA512};
use aws_lc_rs::kem::{DecapsulationKey, EncapsulationKey, ML_KEM_768};
use aws_lc_rs::{hkdf, rand};
use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD as BASE64};

/// How many of a person's keys are remembered, for frames still arriving.
pub const KEYRING: usize = 16;
const KEY_BYTES: usize = 32;
/// What the ML-KEM secret is opened with, in front of everything sealed.
const CIPHERTEXT_BYTES: usize = 1088;
const PURPOSE: &str = "slyng call key v2";
/// Messages to and from viewers can't be longer.
const MAX_MESSAGE: usize = 15_000;

/// Something was wrong with a key or a message. It doesn't say what.
#[derive(Debug, PartialEq, Eq)]
pub struct Refused;

impl From<aws_lc_rs::error::Unspecified> for Refused {
    fn from(_: aws_lc_rs::error::Unspecified) -> Self {
        Self
    }
}

impl From<aws_lc_rs::error::KeyRejected> for Refused {
    fn from(_: aws_lc_rs::error::KeyRejected) -> Self {
        Self
    }
}

pub fn hash_of(bytes: &[u8]) -> String {
    BASE64.encode(digest(&SHA256, bytes))
}

struct KeyLength;
impl hkdf::KeyType for KeyLength {
    fn len(&self) -> usize {
        KEY_BYTES
    }
}

fn derive(secret: &[u8], salt: &[u8], info: &[u8]) -> Result<LessSafeKey, Refused> {
    let mut key = [0; KEY_BYTES];
    hkdf::Salt::new(hkdf::HKDF_SHA256, salt)
        .extract(secret)
        .expand(&[info], KeyLength)?
        .fill(&mut key)?;
    Ok(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &key)?))
}

/// What frames are encrypted with, as LiveKit's apps derive it.
pub fn frame_key(secret: &[u8]) -> LessSafeKey {
    derive(secret, b"LKFrameEncryptionKey", &[0; 128]).expect("32 bytes are within what HKDF gives")
}

/// nonce | ciphertext | tag. Opening fails unless `context` is the same.
fn seal(key: &LessSafeKey, context: &str, plain: &[u8]) -> Result<Vec<u8>, Refused> {
    let mut nonce = [0; NONCE_LEN];
    rand::fill(&mut nonce)?;
    let mut sealed = plain.to_vec();
    let aad = Aad::from(context.as_bytes());
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), aad, &mut sealed)?;
    Ok([&nonce[..], &sealed].concat())
}

fn open(key: &LessSafeKey, context: &str, sealed: &[u8]) -> Result<Vec<u8>, Refused> {
    let (nonce, body) = sealed.split_at_checked(NONCE_LEN).ok_or(Refused)?;
    let nonce = Nonce::try_assume_unique_for_key(nonce)?;
    let mut body = body.to_vec();
    let length = key
        .open_in_place(nonce, Aad::from(context.as_bytes()), &mut body)?
        .len();
    body.truncate(length);
    Ok(body)
}

/// What it takes to seal something for someone in the call.
pub struct Receiver<'a> {
    pub public_key: &'a str,
    pub kem_key: &'a [u8],
}

/// Ours, for one call.
pub struct KeyPair {
    private: agreement::PrivateKey,
    /// The P-256 key, as others see it.
    pub public_key: String,
    kem: DecapsulationKey,
    /// The ML-KEM key. It goes to others in the call, being too long for the token.
    pub kem_key: Vec<u8>,
    /// Hash of that, which the server puts in front of everyone.
    pub pq_key_hash: String,
}

impl KeyPair {
    pub fn new() -> Result<Self, Refused> {
        let private = agreement::PrivateKey::generate(&ECDH_P256)?;
        Self::from_parts(private, DecapsulationKey::generate(&ML_KEM_768)?, None)
    }

    fn from_parts(
        private: agreement::PrivateKey,
        kem: DecapsulationKey,
        kem_key: Option<Vec<u8>>,
    ) -> Result<Self, Refused> {
        let kem_key = match kem_key {
            Some(key) => key,
            None => kem.encapsulation_key()?.key_bytes()?.as_ref().to_vec(),
        };
        Ok(Self {
            public_key: BASE64.encode(private.compute_public_key()?),
            pq_key_hash: hash_of(&kem_key),
            private,
            kem,
            kem_key,
        })
    }

    fn agree(&self, theirs: &str) -> Result<Vec<u8>, Refused> {
        let theirs = BASE64.decode(theirs).map_err(|_| Refused)?;
        // Only the form everyone uses.
        if theirs.len() != 65 || theirs[0] != 4 {
            return Err(Refused);
        }
        let theirs = UnparsedPublicKey::new(&ECDH_P256, theirs);
        agreement::agree(&self.private, theirs, Refused, |secret| Ok(secret.to_vec()))
    }

    /// Both secrets go in, so whoever wants the key has to break both algorithms.
    fn hybrid(&self, theirs: &str, secret: &[u8], info: [&str; 5]) -> Result<LessSafeKey, Refused> {
        let both = [&self.agree(theirs)?[..], secret].concat();
        derive(&both, &[], info.join("\n").as_bytes())
    }

    /// For one person only, with an ML-KEM secret that is new every time.
    fn seal_to(
        &self,
        theirs: &Receiver,
        purpose: &str,
        context: &str,
        plain: &[u8],
    ) -> Result<Vec<u8>, Refused> {
        let (ciphertext, secret) =
            EncapsulationKey::new(&ML_KEM_768, theirs.kem_key)?.encapsulate()?;
        let hashes = [hash_of(theirs.kem_key), hash_of(ciphertext.as_ref())];
        let info = [
            purpose,
            &self.public_key,
            theirs.public_key,
            &hashes[0],
            &hashes[1],
        ];
        let key = self.hybrid(theirs.public_key, secret.as_ref(), info)?;
        Ok([ciphertext.as_ref(), &seal(&key, context, plain)?].concat())
    }

    fn open_from(
        &self,
        theirs: &str,
        purpose: &str,
        context: &str,
        message: &[u8],
    ) -> Result<Vec<u8>, Refused> {
        let (ciphertext, sealed) = message.split_at_checked(CIPHERTEXT_BYTES).ok_or(Refused)?;
        let secret = self.kem.decapsulate(ciphertext.into())?;
        let hash = hash_of(ciphertext);
        let info = [purpose, theirs, &self.public_key, &self.pq_key_hash, &hash];
        open(
            &self.hybrid(theirs, secret.as_ref(), info)?,
            context,
            sealed,
        )
    }

    /// Our key for sound and pictures, for one person.
    pub fn seal_media_key(
        &self,
        theirs: &Receiver,
        call: &str,
        sender: &str,
        key: &MediaKey,
    ) -> Result<Vec<u8>, Refused> {
        let plain = [&key.epoch.to_be_bytes()[..], &key.bytes].concat();
        self.seal_to(theirs, PURPOSE, &format!("{call}\n{sender}"), &plain)
    }

    /// Fails unless it was sealed by `sender`, in this call, for us.
    pub fn open_media_key(
        &self,
        theirs: &str,
        call: &str,
        sender: &str,
        message: &[u8],
    ) -> Result<MediaKey, Refused> {
        let plain = self.open_from(theirs, PURPOSE, &format!("{call}\n{sender}"), message)?;
        let (epoch, bytes) = plain.split_first_chunk::<4>().ok_or(Refused)?;
        Ok(MediaKey {
            epoch: u32::from_be_bytes(*epoch),
            bytes: bytes.try_into().map_err(|_| Refused)?,
        })
    }
}

/// A key for someone's sound and pictures. Later ones have a higher `epoch`.
#[derive(Clone, PartialEq, Eq)]
pub struct MediaKey {
    pub epoch: u32,
    pub bytes: [u8; KEY_BYTES],
}

impl std::fmt::Debug for MediaKey {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "MediaKey({})", self.epoch)
    }
}

impl MediaKey {
    pub fn new(epoch: u32) -> Self {
        let mut bytes = [0; KEY_BYTES];
        rand::fill(&mut bytes).expect("the system has random numbers");
        Self { epoch, bytes }
    }
}

/// Thirty digits that are the same for everyone only if they all see the same
/// people with the same keys. Takes `did`, public key and hash of each.
pub fn call_code<'a>(people: impl IntoIterator<Item = (&'a str, &'a str, &'a str)>) -> Vec<String> {
    let people = people.into_iter();
    let mut lines: Vec<_> = people
        .map(|(did, key, hash)| format!("{did} {key} {hash}"))
        .collect();
    // JavaScript sorts by UTF-16 units.
    lines.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    lines.insert(0, "slyng call code v2".into());
    let hash = digest(&SHA512, lines.join("\n").as_bytes());
    let group = |bytes: &[u8]| {
        bytes
            .iter()
            .fold(0, |sum, byte| sum << 8 | u64::from(*byte))
    };
    let groups = hash.as_ref().chunks(5).take(6);
    groups
        .map(|bytes| format!("{:05}", group(bytes) % 100_000))
        .collect()
}

/// Seals messages to viewers with a key made from the media keys, and opens
/// theirs. See `specs/streams` in the docs.
pub struct StreamBox {
    call: String,
    did: String,
    keys: HashMap<String, [Option<LessSafeKey>; KEYRING]>,
    own: usize,
}

impl StreamBox {
    pub fn new(call: &str, did: &str) -> Self {
        Self {
            call: call.into(),
            did: did.into(),
            keys: HashMap::new(),
            own: 0,
        }
    }

    pub fn set_key(&mut self, did: &str, key: &MediaKey) {
        let index = key.epoch as usize % KEYRING;
        let made = derive(&key.bytes, &[], b"slyng stream v1").ok();
        self.keys.entry(did.into()).or_default()[index] = made;
        if did == self.did {
            self.own = index;
        }
    }

    fn context(&self, topic: &str, sender: &str) -> String {
        format!("{topic}\n{}\n{sender}", self.call)
    }

    pub fn seal(&self, topic: &str, message: &serde_json::Value) -> Result<Vec<u8>, Refused> {
        let key = self
            .keys
            .get(&self.did)
            .and_then(|ring| ring[self.own].as_ref());
        let plain = message.to_string();
        let sealed = seal(
            key.ok_or(Refused)?,
            &self.context(topic, &self.did),
            plain.as_bytes(),
        )?;
        if sealed.len() >= MAX_MESSAGE {
            return Err(Refused);
        }
        Ok([&[self.own as u8][..], &sealed].concat())
    }

    /// None unless `from` sealed it in this call, for this topic.
    pub fn open(&self, from: &str, topic: &str, message: &[u8]) -> Option<serde_json::Value> {
        let (index, sealed) = message
            .split_first()
            .filter(|_| message.len() <= MAX_MESSAGE)?;
        let key = self.keys.get(from)?.get(usize::from(*index))?.as_ref()?;
        let plain = open(key, &self.context(topic, from), sealed).ok()?;
        serde_json::from_slice(&plain).ok()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::Value;

    /// Made by `conformance/generate.mjs` with the code that the apps run.
    pub fn made() -> Value {
        serde_json::from_str(include_str!("../../conformance/call-keys.json")).unwrap()
    }
    pub fn bytes(value: &Value) -> Vec<u8> {
        BASE64.decode(value.as_str().unwrap()).unwrap()
    }
    pub fn text(value: &Value) -> &str {
        value.as_str().unwrap()
    }

    fn pair(from: &Value) -> KeyPair {
        let private = agreement::PrivateKey::from_private_key(&ECDH_P256, &bytes(&from["private"]));
        let kem = DecapsulationKey::new(&ML_KEM_768, &bytes(&from["kem_secret"])).unwrap();
        let pair = KeyPair::from_parts(private.unwrap(), kem, Some(bytes(&from["kem_public"])));
        let pair = pair.unwrap();
        assert_eq!(pair.public_key, text(&from["public"]));
        assert_eq!(pair.pq_key_hash, text(&from["pq_key_hash"]));
        pair
    }

    #[test]
    fn opens_what_the_apps_sealed() {
        let made = made();
        let teo = pair(&made["teo"]);
        let maren = text(&made["maren"]["public"]);
        for sealed in made["sealed"].as_array().unwrap() {
            let message = bytes(&sealed["message"]);
            let open = |call, sender, theirs| teo.open_media_key(theirs, call, sender, &message);
            let key = open("call", "maren", maren).unwrap();
            assert_eq!(u64::from(key.epoch), sealed["epoch"].as_u64().unwrap());
            assert_eq!(key.bytes[..], bytes(&sealed["key"]));
            // Another call, another sender, another key.
            assert!(open("elsewhere", "maren", maren).is_err());
            assert!(open("call", "ines", maren).is_err());
            assert!(open("call", "maren", &teo.public_key).is_err());
            for at in [0, 1087, 1088, message.len() - 1] {
                let mut changed = message.clone();
                changed[at] ^= 1;
                assert!(teo
                    .open_media_key(maren, "call", "maren", &changed)
                    .is_err());
            }
            assert!(teo
                .open_media_key(maren, "call", "maren", &message[..1088])
                .is_err());
        }
    }

    #[test]
    fn opens_what_openssl_sealed() {
        let made = &made()["openssl"];
        let receiver = pair(&made["receiver"]);
        let [from, purpose, context] =
            ["sender", "purpose", "context"].map(|name| text(&made[name]));
        let plain = receiver
            .open_from(from, purpose, context, &bytes(&made["message"]))
            .unwrap();
        assert_eq!(plain, text(&made["plain"]).as_bytes());
    }

    #[test]
    fn gets_nists_own_secrets() {
        for case in made()["nist"].as_array().unwrap() {
            let kem = DecapsulationKey::new(&ML_KEM_768, &bytes(&case["dk"])).unwrap();
            let secret = kem.decapsulate(bytes(&case["c"])[..].into()).unwrap();
            assert_eq!(secret.as_ref(), bytes(&case["k"]), "{}", case["id"]);
        }
    }

    #[test]
    fn seals_for_one_person() {
        let [maren, teo, mallory] = [(); 3].map(|_| KeyPair::new().unwrap());
        let to = |pair: &KeyPair| (pair.public_key.clone(), pair.kem_key.clone());
        let (public_key, kem_key) = to(&teo);
        let theirs = Receiver {
            public_key: &public_key,
            kem_key: &kem_key,
        };
        let key = MediaKey::new(7);
        let sealed = maren
            .seal_media_key(&theirs, "call", "maren", &key)
            .unwrap();
        assert_eq!(sealed.len(), 1152);
        let open =
            |pair: &KeyPair| pair.open_media_key(&maren.public_key, "call", "maren", &sealed);
        assert_eq!(open(&teo), Ok(key.clone()));
        assert!(open(&mallory).is_err());
        let again = maren
            .seal_media_key(&theirs, "call", "maren", &key)
            .unwrap();
        assert_ne!(again[..1088], sealed[..1088]);
        for kem_key in [vec![255; 1184], vec![0; 10]] {
            let theirs = Receiver {
                public_key: &public_key,
                kem_key: &kem_key,
            };
            assert!(maren
                .seal_media_key(&theirs, "call", "maren", &key)
                .is_err());
        }
    }

    #[test]
    fn has_the_same_code() {
        for case in made()["codes"].as_array().unwrap() {
            let people = case["people"].as_array().unwrap();
            let people = people.iter().map(|p| {
                (
                    text(&p["did"]),
                    text(&p["publicKey"]),
                    text(&p["pqKeyHash"]),
                )
            });
            assert_eq!(Value::from(call_code(people)), case["code"]);
        }
    }

    #[test]
    fn reads_messages_of_viewers() {
        let made = &made()["stream"];
        let mut ours = StreamBox::new("call", "teo");
        for sealed in made.as_array().unwrap() {
            let bytes: [u8; 32] = bytes(&sealed["key"]).try_into().unwrap();
            let key = MediaKey {
                epoch: sealed["epoch"].as_u64().unwrap() as u32,
                bytes,
            };
            ours.set_key("maren", &key);
            ours.set_key("teo", &key);
            let (topic, message) = (text(&sealed["topic"]), self::bytes(&sealed["message"]));
            assert_eq!(
                ours.open("maren", topic, &message).as_ref(),
                Some(&sealed["content"])
            );
            assert_eq!(ours.open("maren", "other", &message), None);
            assert_eq!(ours.open("ines", topic, &message), None);
            let own = ours.seal(topic, &sealed["content"]).unwrap();
            assert_eq!(
                ours.open("teo", topic, &own).as_ref(),
                Some(&sealed["content"])
            );
        }
        let long = serde_json::json!("x".repeat(MAX_MESSAGE));
        assert!(ours.seal("t", &long).is_err());
    }
}
