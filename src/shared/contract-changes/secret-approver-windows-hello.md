`inf:secrets:enroll` takes either `key` or the new `cannot: "windows-hello"`, which a Windows PC asked to approve secret uses sends while its Windows Hello is not set up, so it keeps and offers no key.
The home then answers that PC's waiting entry in the Secrets view's `phones` with the new optional `needs: "windows-hello"`, which Settings → Devices shows as a line saying to set Windows Hello up on that PC.
An approval device's `key` may now be an RSA-2048 key with exponent 65537, as Windows Hello holds, beside the P-256 key a phone or Mac offers; its decision signature is RSASSA-PKCS1-v1_5 over SHA-256.
A remote decision's `signature`, in `inf:secrets:decide`, a signed removal's proof and a key bring, may now be up to 512 characters long, the length of that RSA-2048 signature.
An older home refuses the `cannot` field, an RSA key and a longer signature, so a Windows PC never approves there and the home's row keeps waiting.
An older view ignores `needs`.
