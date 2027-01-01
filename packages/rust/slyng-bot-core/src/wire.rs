//! Reads a request as it goes over the line, with the names of `bot.proto`, the way the site does.

use crate::proto::MESSAGES;
use serde_json::{Map, Value};

pub enum Kind {
    Text,
    Flag,
    Count,
    Nested(usize),
}
pub struct Field {
    pub number: u64,
    pub name: &'static str,
    pub kind: Kind,
    pub many: bool,
}
pub type Message = &'static [Field];

/// None if it is broken.
pub fn read(message: &str, bytes: &[u8]) -> Option<Map<String, Value>> {
    let (_, fields) = MESSAGES.iter().find(|(name, _)| *name == message)?;
    fields_of(fields, bytes)
}

fn varint(bytes: &mut &[u8]) -> Option<u64> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let (first, rest) = bytes.split_first()?;
        *bytes = rest;
        value |= u64::from(first & 0x7f) << shift;
        if first & 0x80 == 0 {
            return Some(value);
        }
    }
    None
}
fn take<'a>(bytes: &mut &'a [u8], length: u64) -> Option<&'a [u8]> {
    let (taken, rest) = bytes.split_at_checked(usize::try_from(length).ok()?)?;
    *bytes = rest;
    Some(taken)
}

fn fields_of(fields: &[Field], mut bytes: &[u8]) -> Option<Map<String, Value>> {
    let mut found = Map::new();
    // An empty list and none at all look the same, so it is always there.
    for field in fields.iter().filter(|field| field.many) {
        found.insert(field.name.into(), Value::Array(vec![]));
    }
    while !bytes.is_empty() {
        let tag = varint(&mut bytes)?;
        let (mut number, mut inside) = (0, &[][..]);
        match tag & 7 {
            0 => number = varint(&mut bytes)?,
            1 => inside = take(&mut bytes, 8)?,
            2 => {
                let length = varint(&mut bytes)?;
                inside = take(&mut bytes, length)?;
            }
            5 => inside = take(&mut bytes, 4)?,
            _ => return None,
        }
        let Some(field) = fields.iter().find(|field| field.number == tag >> 3) else {
            continue;
        };
        let value = match (&field.kind, tag & 7) {
            (Kind::Text, 2) => std::str::from_utf8(inside).ok()?.into(),
            (Kind::Flag, 0) => (number != 0).into(),
            (Kind::Count, 0) => number.into(),
            (Kind::Nested(at), 2) => fields_of(MESSAGES[*at].1, inside)?.into(),
            _ => return None,
        };
        match found.get_mut(field.name) {
            Some(Value::Array(list)) if field.many => list.push(value),
            _ => {
                found.insert(field.name.into(), value);
            }
        }
    }
    Some(found)
}
