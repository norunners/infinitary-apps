package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/**
 * docs/secrets.md, "Remote decisions": the phone signs exactly the bytes the home's verifier checks. The two fixtures are
 * real challenges from a disposable home, signed on an iPhone and checked by the home's own verifier in
 * src/core/secrets/approvals.test.ts; the Kotlin `PhoneDecision` must rebuild each message byte for byte, so the signature
 * the fixture holds verifies over the Kotlin bytes, and the code the person compares is the home's.
 */
class ApprovalTest {
    private fun verifies(key: String, message: String, signature: String): Boolean {
        val public = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(key)))
        return Signature.getInstance("SHA256withECDSA").run {
            initVerify(public); update(message.toByteArray(Charsets.UTF_8)); verify(Base64.getDecoder().decode(signature))
        }
    }

    @Test fun buildsTheOneUseMessageTheHomeChecks() {
        val fixture = iosFixture("secrets.json")
        val fields = fixture["fields"]
        val message = PhoneDecision.message(fields["home"].text!!, fields["device"].text!!, fields["generation"].whole!!,
            fields["request"].text!!, fields["digest"].text!!, fields["nonce"].text!!, fields["expires"].numeric!!.toLong())
        assertEquals(fixture["message"].text, message)
        assertTrue(verifies(fixture["key"].text!!, message, fixture["signature"].text!!))
        assertEquals(fixture["code"].text, ApprovalKey.code(fixture["key"].text!!))
    }

    @Test fun buildsTheRowsMessageTheHomeChecksAndOnlyInItsOrder() {
        val fixture = iosFixture("secrets-rows.json")
        val fields = fixture["fields"]
        val uses = fields["uses"].list.map {
            PhoneDecision.Use(it["request"].text!!, it["digest"].text!!, it["nonce"].text!!, it["expires"].numeric!!.toLong())
        }
        fun message(uses: List<PhoneDecision.Use>, task: Boolean = false) =
            PhoneDecision.rowsMessage(fields["home"].text!!, fields["device"].text!!, fields["generation"].whole!!, uses, task)
        assertEquals(fixture["message"].text, message(uses))
        assertTrue(verifies(fixture["key"].text!!, message(uses), fixture["signature"].text!!))
        // The same signature never covers the rows in another order, a row fewer, or Allow for this task.
        assertFalse(verifies(fixture["key"].text!!, message(uses.reversed()), fixture["signature"].text!!))
        assertFalse(verifies(fixture["key"].text!!, message(uses.drop(1)), fixture["signature"].text!!))
        assertFalse(verifies(fixture["key"].text!!, message(uses, task = true), fixture["signature"].text!!))
        assertEquals(fixture["code"].text, ApprovalKey.code(fixture["key"].text!!))
    }
}
