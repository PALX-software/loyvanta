"""Genera la sentencia para asignar la contraseña de `loyvanta_api` sin que quede en los registros.

Uso (en tu computadora, no en un servidor compartido):
    python3 infra/supabase/scram-password.py

Pide la contraseña sin mostrarla y escribe un `ALTER ROLE ... PASSWORD 'SCRAM-SHA-256$...'`.
Pega esa sentencia SOLO en el SQL Editor del proyecto Supabase de Loyvanta (o con
`psql -f archivo.sql`); nunca dentro de comillas dobles en una terminal, porque el
signo $ del verificador se alteraría. Lo que queda
registrado es el verificador SCRAM, no la contraseña. Usa una contraseña larga y
aleatoria (por ejemplo, de tu gestor de contraseñas, 32+ caracteres).
"""
import base64
import getpass
import hashlib
import hmac
import os
import sys

ITERATIONS = 4096


def scram_verifier(password: str, salt: bytes | None = None, iterations: int = ITERATIONS) -> str:
    salt = salt or os.urandom(16)
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    client_key = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
    stored_key = hashlib.sha256(client_key).digest()
    server_key = hmac.new(salted, b"Server Key", hashlib.sha256).digest()
    b64 = lambda b: base64.b64encode(b).decode()
    return f"SCRAM-SHA-256${iterations}:{b64(salt)}${b64(stored_key)}:{b64(server_key)}"


if __name__ == "__main__":
    role = sys.argv[1] if len(sys.argv) > 1 else "loyvanta_api"
    if role != "loyvanta_api":
        raise SystemExit("Solo se admite el rol loyvanta_api.")
    first = getpass.getpass("Contraseña para loyvanta_api: ")
    if len(first) < 24:
        raise SystemExit("Usa al menos 24 caracteres.")
    if not all(33 <= ord(ch) <= 126 for ch in first):
        raise SystemExit("Usa solo caracteres ASCII imprimibles, sin espacios ni acentos.")
    if getpass.getpass("Repítela: ") != first:
        raise SystemExit("No coinciden.")
    print(f"ALTER ROLE {role} PASSWORD '{scram_verifier(first)}';")
