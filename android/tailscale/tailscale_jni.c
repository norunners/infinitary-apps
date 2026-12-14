// The JNI side of the app's Tailscale device: com.getinfinitary.app.TailscaleLibrary's native methods, each a call into
// tailscale.go's exports. Strings cross as modified UTF-8 from Java and plain C strings from Go; every C string Go
// returns is freed here.
#include <jni.h>
#include <stdlib.h>
#include "_cgo_export.h"

static jstring take(JNIEnv *env, char *text) {
	if (text == NULL) return NULL;
	jstring out = (*env)->NewStringUTF(env, text);
	infTailscaleFree(text);
	return out;
}

JNIEXPORT jstring JNICALL Java_com_getinfinitary_app_TailscaleLibrary_start(JNIEnv *env, jobject self, jstring dir, jstring hostname) {
	const char *d = (*env)->GetStringUTFChars(env, dir, NULL);
	const char *h = (*env)->GetStringUTFChars(env, hostname, NULL);
	char *error = infTailscaleStart((char *)d, (char *)h);
	(*env)->ReleaseStringUTFChars(env, dir, d);
	(*env)->ReleaseStringUTFChars(env, hostname, h);
	return take(env, error);
}

JNIEXPORT jstring JNICALL Java_com_getinfinitary_app_TailscaleLibrary_status(JNIEnv *env, jobject self) {
	return take(env, infTailscaleStatus());
}

JNIEXPORT jstring JNICALL Java_com_getinfinitary_app_TailscaleLibrary_proxy(JNIEnv *env, jobject self) {
	return take(env, infTailscaleProxy());
}

JNIEXPORT void JNICALL Java_com_getinfinitary_app_TailscaleLibrary_stop(JNIEnv *env, jobject self) {
	infTailscaleStop();
}
