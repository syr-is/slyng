# Starts LiveKit and a TURN server for tests/livekit.rs, or stops them. Has to be
# read into the shell, as it also says where they are:
#   . core/tests/servers.sh up [udp|tcp|tls]
#   . core/tests/servers.sh down
# Everything stays on this computer.
name=slyng-media-test
docker rm -f "$name-livekit" "$name-turn" >/dev/null 2>&1
docker network rm "$name" >/dev/null 2>&1

if [ "$1" = up ]; then
	protocol=${2:-udp}
	files=${TMPDIR:-/tmp}/slyng-media-test
	mkdir -p "$files"
	openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
		-addext subjectAltName=DNS:localhost -addext basicConstraints=CA:FALSE \
		-keyout "$files/key.pem" -out "$files/cert.pem" 2>/dev/null
	chmod 644 "$files/key.pem"
	port=3478
	[ "$protocol" = tls ] && port=5349
	# LiveKit is at an address that only the TURN server and its own port reach.
	docker network create --subnet 172.31.219.0/24 "$name" >/dev/null
	docker run -d --name "$name-livekit" --network "$name" --ip 172.31.219.2 \
		-p 127.0.0.1:9786:9786 -p 127.0.0.1:9788:9788/udp -p 127.0.0.1:9787:9787 \
		-e "LIVEKIT_KEYS=e2ekey: slyng-e2e-livekit-secret-0000000000" \
		-e "LIVEKIT_CONFIG=port: 9786
rtc:
  udp_port: 9788
  tcp_port: 9787
  turn_servers:
    - { host: localhost, port: $port, protocol: $protocol, username: bot, credential: secret }" \
		livekit/livekit-server:v1.9 --bind 0.0.0.0 --node-ip "${NODE_IP:-127.0.0.1}" >/dev/null
	docker run -d --name "$name-turn" --network "$name" --ip 172.31.219.3 \
		-p 127.0.0.1:3478:3478/udp -p 127.0.0.1:3478:3478 -p 127.0.0.1:5349:5349 \
		-v "$files:/certs:ro" coturn/coturn:4.7-alpine \
		-n --log-file=stdout --lt-cred-mech --user=bot:secret --realm=test \
		--cert=/certs/cert.pem --pkey=/certs/key.pem --allow-loopback-peers \
		--cli-password=none >/dev/null
	export SLYNG_TEST_LIVEKIT=ws://localhost:9786
	export SLYNG_TEST_CONTAINER=$name-livekit
	# Trust that certificate besides the usual ones.
	export SSL_CERT_FILE=$files/cert.pem
	sleep 3
fi
