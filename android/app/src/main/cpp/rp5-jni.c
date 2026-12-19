// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Kotlin's way into lib/src/rp5_link.c, see Link.kt.

#include <jni.h>
#include <string.h>

#include <chiaki/rp5_link.h>

#include "chiaki-jni.h"

#define RP5_FCN(name) Java_com_whistlow_remoteplay5_Native_##name

/** As bytes: a console's name can hold characters that NewStringUTF() does not take. */
static jbyteArray take(JNIEnv *env, char *s)
{
	if(!s)
		return NULL;
	jsize n = (jsize)strlen(s);
	jbyteArray r = E->NewByteArray(env, n);
	if(r)
		E->SetByteArrayRegion(env, r, 0, n, (const jbyte *)s);
	rp5_string_free(s);
	return r;
}

JNIEXPORT jbyteArray JNICALL RP5_FCN(find)(JNIEnv *env, jobject obj, jstring home_j, jstring away_j, jstring id_j, jint timeout_ms)
{
	const char *home = E->GetStringUTFChars(env, home_j, NULL);
	const char *away = E->GetStringUTFChars(env, away_j, NULL);
	const char *id = E->GetStringUTFChars(env, id_j, NULL);
	char *r = rp5_find(home, away, id, timeout_ms);
	E->ReleaseStringUTFChars(env, home_j, home);
	E->ReleaseStringUTFChars(env, away_j, away);
	E->ReleaseStringUTFChars(env, id_j, id);
	return take(env, r);
}

JNIEXPORT jbyteArray JNICALL RP5_FCN(scan)(JNIEnv *env, jobject obj, jint timeout_ms)
{
	return take(env, rp5_scan(timeout_ms));
}

JNIEXPORT jbyteArray JNICALL RP5_FCN(awayStatus)(JNIEnv *env, jobject obj, jstring host_j, jint timeout_ms)
{
	const char *host = E->GetStringUTFChars(env, host_j, NULL);
	char *r = rp5_away_status(host, timeout_ms);
	E->ReleaseStringUTFChars(env, host_j, host);
	return take(env, r);
}

JNIEXPORT jlong JNICALL RP5_FCN(pairStart)(JNIEnv *env, jobject obj, jstring host_j, jstring pin_j, jstring account_j)
{
	const char *host = E->GetStringUTFChars(env, host_j, NULL);
	const char *pin = E->GetStringUTFChars(env, pin_j, NULL);
	const char *account = E->GetStringUTFChars(env, account_j, NULL);
	Rp5Pair *p = rp5_pair_start(host, pin, account);
	E->ReleaseStringUTFChars(env, host_j, host);
	E->ReleaseStringUTFChars(env, pin_j, pin);
	E->ReleaseStringUTFChars(env, account_j, account);
	return (jlong)(intptr_t)p;
}

JNIEXPORT jbyteArray JNICALL RP5_FCN(pairPoll)(JNIEnv *env, jobject obj, jlong p)
{
	return take(env, rp5_pair_poll((Rp5Pair *)(intptr_t)p));
}

JNIEXPORT void JNICALL RP5_FCN(pairFree)(JNIEnv *env, jobject obj, jlong p)
{
	rp5_pair_free((Rp5Pair *)(intptr_t)p);
}

JNIEXPORT void JNICALL RP5_FCN(wake)(JNIEnv *env, jobject obj, jstring host_j, jstring key_j)
{
	const char *host = E->GetStringUTFChars(env, host_j, NULL);
	const char *key = E->GetStringUTFChars(env, key_j, NULL);
	rp5_wake(host, key);
	E->ReleaseStringUTFChars(env, host_j, host);
	E->ReleaseStringUTFChars(env, key_j, key);
}

JNIEXPORT jstring JNICALL RP5_FCN(quitText)(JNIEnv *env, jobject obj, jint reason)
{
	return E->NewStringUTF(env, rp5_quit_text(reason));
}
