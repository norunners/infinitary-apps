#!/usr/bin/env bash
# Synthetic certificate files in the shapes an organization or a Windows
# export takes, for customApiCertificates.integration.test.ts. Every key is
# made here, in the given folder, for that test alone; only the gateway's
# server key is kept, so the test can serve TLS.
#
# Usage: make-certs.sh <dir> [server name]
#
# Dates come from `openssl ca -startdate/-enddate`, which OpenSSL 3.0 and
# LibreSSL both take: `req -not_before` needs OpenSSL 3.4, which CI lacks.
set -euo pipefail
dir="${1:?usage: make-certs.sh <dir> [server name]}"
host="${2:-gateway.example.test}"
mkdir -p "$dir"
cd "$dir"

cat >ca.cnf <<'EOF'
[req]
distinguished_name=dn
prompt=no
[dn]
CN=unused
[ca_ext]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
EOF

key() { openssl ecparam -name prime256v1 -genkey -noout -out "$1.key" 2>/dev/null; }
# A self-signed CA valid from now for ten years.
ca() {
  key "$1"
  openssl req -x509 -new -key "$1.key" -out "$1.pem" -days 3650 -config ca.cnf \
    -extensions ca_ext -subj "/CN=$2" 2>/dev/null
}

ca root "Example Corp Root CA"
openssl x509 -in root.pem -outform DER -out root.der
for i in 1 2 3 4 5 6 7 8 9; do ca "ca$i" "Example Corp Issuing CA $i"; done

# Self-signed CAs with fixed dates: one long expired, one not valid until 2090.
mkdir -p db/new
: >db/index
echo 01 >db/serial
cat >dated.cnf <<'EOF'
[ca]
default_ca=local
[local]
database=db/index
serial=db/serial
new_certs_dir=db/new
default_md=sha256
policy=any
x509_extensions=ca_ext
unique_subject=no
[any]
commonName=supplied
[ca_ext]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
EOF
dated() {
  key "$1"
  openssl req -new -key "$1.key" -out "$1.csr" -config ca.cnf -subj "/CN=$2" 2>/dev/null
  openssl ca -batch -config dated.cnf -selfsign -keyfile "$1.key" -in "$1.csr" -out "$1.pem" \
    -startdate "$3" -enddate "$4" -notext 2>/dev/null
}
dated expired "Example Corp Old Root CA" 20200101000000Z 20230101000000Z
dated future "Example Corp Next Root CA" 20900101000000Z 20910101000000Z

# The gateway's own server certificate, signed by the root.
key leaf
openssl req -new -key leaf.key -out leaf.csr -config ca.cnf -subj "/CN=$host" 2>/dev/null
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:%s\nauthorityKeyIdentifier=keyid\n' \
  "$host" >leaf.ext
openssl x509 -req -in leaf.csr -CA root.pem -CAkey root.key -set_serial 2 -out leaf.pem \
  -days 30 -extfile leaf.ext 2>/dev/null

# The shapes people choose.
{
  printf 'Bag Attributes\n    friendlyName: Example Corp Root CA\nsubject=CN=Example Corp Root CA\nissuer=CN=Example Corp Root CA\n'
  cat root.pem
} >root-bag.pem
{
  printf '# Example Corp Root CA\n'
  cat root.pem
} >root-comment.pem
sed 's/$/\r/' root.pem >root-crlf.pem
{
  printf '\xef\xbb\xbf'
  cat root.pem
} >root-bom.pem
# Windows tools save text as UTF-16 little-endian behind its byte order mark.
{
  printf '\xff\xfe'
  iconv -f UTF-8 -t UTF-16LE root.pem
} >root-utf16.pem
cat leaf.pem root.pem >chain-with-leaf.pem
cat root.pem expired.pem >with-expired.pem
cat root.pem root.pem >duplicate.pem
cat ca1.pem ca2.pem ca3.pem ca4.pem ca5.pem ca6.pem ca7.pem ca8.pem >eight.pem
cat ca1.pem ca2.pem ca3.pem ca4.pem ca5.pem ca6.pem ca7.pem ca8.pem ca9.pem >nine.pem
cat root.pem root.key >key-and-cert.pem
openssl crl2pkcs7 -nocrl -certfile root.pem -out root.p7b
openssl crl2pkcs7 -nocrl -certfile root.pem -outform DER -out root-p7b.der
cat root.pem leaf.csr >with-request.pem
{
  printf 'Bag Attributes\n    friendlyName: gateway\nsubject=CN=%s\nissuer=CN=Example Corp Root CA\n' "$host"
  cat leaf.pem
  printf '# Example Corp Root CA\n'
  cat root.pem expired.pem root.pem
} >mixed-bundle.pem
printf 'not a certificate\n' >unreadable.pem

rm -rf db ca.cnf dated.cnf leaf.ext ./*.csr root.key ca?.key expired.key future.key
