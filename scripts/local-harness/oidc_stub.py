#!/usr/bin/env python3
"""Local OIDC authorization-code provider for the SoftwareLifeCycle dev harness.

Not a general-purpose identity provider and never for a real environment:
every /authorize request is approved for the single configured synthetic subject.
"""
import base64
import hashlib
import json
import os
import ssl
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

STATE_DIR = os.environ.get('HARNESS_STATE_DIR') or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), '.state')
HOST = '127.0.0.1'
PORT = int(os.environ.get('OIDC_STUB_PORT', '9443'))
ISSUER = os.environ.get('OIDC_STUB_ISSUER', f'https://{HOST}:{PORT}')
CLIENT_ID = os.environ.get('OIDC_STUB_CLIENT_ID', 'slc-local-web')
AUDIENCE = os.environ.get('OIDC_STUB_AUDIENCE', 'slc-local-api')
SUBJECT = os.environ.get('OIDC_STUB_SUBJECT', 'user-local-1')
EMAIL = os.environ.get('OIDC_STUB_EMAIL', 'local.user@example.invalid')
KEY_FILE = os.path.join(STATE_DIR, 'oidc_rsa_key.pem')

os.makedirs(STATE_DIR, exist_ok=True)

if os.path.exists(KEY_FILE):
    with open(KEY_FILE, 'rb') as handle:
        PRIVATE_KEY = serialization.load_pem_private_key(handle.read(), password=None)
else:
    PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with open(KEY_FILE, 'wb') as handle:
        handle.write(PRIVATE_KEY.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        ))
    os.chmod(KEY_FILE, 0o600)

PUBLIC_KEY = PRIVATE_KEY.public_key()
JWK = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(PUBLIC_KEY))
JWK.update({'kid': 'local-oidc-1', 'use': 'sig', 'alg': 'RS256'})

CODES = {}


def b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode('ascii')


def sign(claims):
    return jwt.encode(claims, PRIVATE_KEY, algorithm='RS256', headers={'kid': JWK['kid']})


class Handler(BaseHTTPRequestHandler):
    server_version = 'local-oidc/1'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        sys.stderr.write('oidc %s\n' % (fmt % args))

    def send_json(self, status, body):
        raw = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        parsed = urlparse(self.path)
        query = {key: values[0] for key, values in parse_qs(parsed.query).items()}
        if parsed.path == '/.well-known/openid-configuration':
            return self.send_json(200, {
                'issuer': ISSUER,
                'authorization_endpoint': f'{ISSUER}/authorize',
                'token_endpoint': f'{ISSUER}/token',
                'jwks_uri': f'{ISSUER}/jwks',
                'response_types_supported': ['code'],
                'subject_types_supported': ['public'],
                'id_token_signing_alg_values_supported': ['RS256'],
                'code_challenge_methods_supported': ['S256'],
            })
        if parsed.path == '/jwks':
            return self.send_json(200, {'keys': [JWK]})
        if parsed.path == '/authorize':
            if query.get('response_type') != 'code' or query.get('client_id') != CLIENT_ID:
                return self.send_json(400, {'error': 'invalid_request'})
            if query.get('code_challenge_method') != 'S256' or not query.get('code_challenge'):
                return self.send_json(400, {'error': 'invalid_request'})
            if not query.get('state') or len(query.get('state', '')) != 43:
                return self.send_json(400, {'error': 'invalid_request'})
            code = b64url(uuid.uuid4().bytes + uuid.uuid4().bytes)
            CODES[code] = {
                'nonce': query.get('nonce', ''),
                'challenge': query['code_challenge'],
                'redirect_uri': query.get('redirect_uri', ''),
                'client_id': query['client_id'],
                'expires': time.time() + 120,
            }
            target = f"{query['redirect_uri']}?{urlencode({'code': code, 'state': query['state']})}"
            self.send_response(302)
            self.send_header('Location', target)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return None
        return self.send_json(404, {'error': 'not_found'})

    def do_POST(self):
        parsed = urlparse(self.path)
        length = int(self.headers.get('content-length') or 0)
        body = parse_qs(self.rfile.read(length).decode('utf-8')) if length else {}
        form = {key: values[0] for key, values in body.items()}
        if parsed.path != '/token':
            return self.send_json(404, {'error': 'not_found'})
        if form.get('grant_type') != 'authorization_code':
            return self.send_json(400, {'error': 'unsupported_grant_type'})
        record = CODES.pop(form.get('code', ''), None)
        if not record or record['expires'] < time.time():
            return self.send_json(400, {'error': 'invalid_grant'})
        if record['client_id'] != form.get('client_id') or record['redirect_uri'] != form.get('redirect_uri'):
            return self.send_json(400, {'error': 'invalid_grant'})
        verifier = form.get('code_verifier', '')
        challenge = b64url(hashlib.sha256(verifier.encode('ascii')).digest())
        if challenge != record['challenge']:
            return self.send_json(400, {'error': 'invalid_grant'})
        now = int(time.time())
        access = sign({'iss': ISSUER, 'aud': AUDIENCE, 'sub': SUBJECT, 'iat': now, 'exp': now + 3600,
                       'email': EMAIL, 'scope': 'openid'})
        identity = sign({'iss': ISSUER, 'aud': CLIENT_ID, 'sub': SUBJECT, 'iat': now, 'exp': now + 3600,
                         'nonce': record['nonce'], 'email': EMAIL})
        return self.send_json(200, {'access_token': access, 'id_token': identity,
                                    'token_type': 'Bearer', 'expires_in': 3600})


def main():
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(os.path.join(STATE_DIR, 'pki', 'chain.pem'),
                            os.path.join(STATE_DIR, 'pki', 'server.key'))
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    print(f'local OIDC ready at {ISSUER} (client {CLIENT_ID}, subject {SUBJECT})', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
