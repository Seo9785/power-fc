# -*- coding: utf-8 -*-
"""잠그기 도우미 (앱 seal.js 의 파이썬 짝).
ECDH P-256(보내는 쪽 일회용 키) → HKDF-SHA256(salt 없음, info) → AES-256-GCM, AAD = 요청 id
모양: {"epk":{"x","y"}, "iv": base64, "ct": base64}

PC 키쌍은 out/pc_key.pem 에만 둠(깃허브에 안 올라감). 공개키만 앱 서버(pc_keys)에 올림.
  python seal_box.py --selftest
"""
import base64, json, os
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
unb64u = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _pub(j):
    j = json.loads(j) if isinstance(j, str) else j
    return ec.EllipticCurvePublicNumbers(int.from_bytes(unb64u(j["x"]), "big"), int.from_bytes(unb64u(j["y"]), "big"), ec.SECP256R1()).public_key()


def pub_jwk(key):
    n = (key.public_key() if hasattr(key, "public_key") else key).public_numbers()
    return json.dumps({"x": b64u(n.x.to_bytes(32, "big")), "y": b64u(n.y.to_bytes(32, "big"))}, separators=(",", ":"))


def _aes(priv, pub, info):
    return AESGCM(HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=info.encode()).derive(priv.exchange(ec.ECDH(), pub)))


def seal(pubkey_jwk, aad, data, info):
    """data: bytes 또는 dict/str → 잠긴 글자"""
    if not isinstance(data, (bytes, bytearray)):
        data = (data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)).encode("utf-8")
    eph = ec.generate_private_key(ec.SECP256R1())
    iv = os.urandom(12)
    ct = _aes(eph, _pub(pubkey_jwk), info).encrypt(iv, bytes(data), str(aad).encode())
    return json.dumps({"epk": json.loads(pub_jwk(eph)), "iv": base64.b64encode(iv).decode(), "ct": base64.b64encode(ct).decode()}, separators=(",", ":"))


def open_(priv, aad, payload, info):
    p = json.loads(payload) if isinstance(payload, str) else payload
    return _aes(priv, _pub(p["epk"]), info).decrypt(base64.b64decode(p["iv"]), base64.b64decode(p["ct"]), str(aad).encode())


def load_or_make_key(path):
    path = Path(path)
    if path.exists():
        return serialization.load_pem_private_key(path.read_bytes(), password=None)
    k = ec.generate_private_key(ec.SECP256R1())
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return k


if __name__ == "__main__":
    k = ec.generate_private_key(ec.SECP256R1())
    s = seal(pub_jwk(k), "id-1", {"a": "테스트"}, "powerfc-consent-v1")
    assert json.loads(open_(k, "id-1", s, "powerfc-consent-v1"))["a"] == "테스트"
    print("잠그기/풀기 OK")
