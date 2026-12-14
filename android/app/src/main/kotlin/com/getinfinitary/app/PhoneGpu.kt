package com.getinfinitary.app

import android.opengl.EGL14
import android.opengl.GLES20

/**
 * What this phone's GPU can hold. A frosted surface draws the screen under it, card bodies included, inside an offscreen
 * layer, where Android gives a WebView a scratch surface as tall as the WebView; a body taller than the GPU's largest
 * texture gets none, and Android ends the app in its render thread. Home keeps the frost only while every card body it
 * keeps fits.
 */
object PhoneGpu {
    /** The smallest largest texture OpenGL ES 2 promises, used until the GPU answers or when it cannot. */
    const val PROMISED_TEXTURE = 2048

    /** The GPU's largest texture side in pixels, read once through a throwaway one-pixel EGL surface. */
    val largestTexture: Int by lazy { runCatching { read() }.getOrNull()?.takeIf { it >= PROMISED_TEXTURE } ?: PROMISED_TEXTURE }

    private fun read(): Int {
        val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        // The display stays initialized: the app's own renderer shares it, so it is never terminated here.
        check(EGL14.eglInitialize(display, IntArray(1), 0, IntArray(1), 0))
        val configs = arrayOfNulls<android.opengl.EGLConfig>(1)
        val count = IntArray(1)
        val wanted = intArrayOf(EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT, EGL14.EGL_NONE)
        check(EGL14.eglChooseConfig(display, wanted, 0, configs, 0, 1, count, 0) && count[0] > 0)
        val context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
        val surface = EGL14.eglCreatePbufferSurface(display, configs[0], intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
        try {
            check(EGL14.eglMakeCurrent(display, surface, surface, context))
            val size = IntArray(1)
            GLES20.glGetIntegerv(GLES20.GL_MAX_TEXTURE_SIZE, size, 0)
            return size[0]
        } finally {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            EGL14.eglDestroySurface(display, surface)
            EGL14.eglDestroyContext(display, context)
        }
    }

    /** True while every kept body, in pixels, fits in a texture `largest` pixels tall. */
    fun bodiesFit(bodies: Collection<Int>, largest: Int): Boolean = bodies.all { it <= largest }
}
