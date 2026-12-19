package org.lwjgl.opengl;

import java.nio.Buffer;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.util.HashSet;
import java.util.Set;
import org.lwjgl.MemoryUtil;

public final class GL11 {
    private static boolean getIntegerLogged = false;
    private static boolean viewportLogged = false;
    private static boolean disableLogged = false;
    private static boolean matrixModeLogged = false;
    private static boolean loadIdentityLogged = false;
    private static boolean colorMaskLogged = false;
    private static boolean pushAttribLogged = false;
    private static boolean popAttribLogged = false;
    private static final Set<String> skippedTexParameterCalls = new HashSet<String>();
    static {
        System.out.println("Bridge GL11.<clinit>()");
    }

    public static final int GL_VERSION = 7938;
    public static final int GL_EXTENSIONS = 7939;
    public static final int GL_VIEWPORT = 2978;

    private static int nextTextureId = 1;
    private static float currentTexCoordS = 0.0f;
    private static float currentTexCoordT = 0.0f;
    private static float savedListTexCoordS = 0.0f;
    private static float savedListTexCoordT = 0.0f;
    private static boolean compilingList = false;
    private static boolean savedListRecording;

    // LWJGL_VERTEX_BATCH_V1: per-primitive fallback for startup and frames
    // where the browser has declined command batching.
    private static final int VERTEX_BATCH_CAPACITY = 1024;
    private static FloatBuffer vertexBatchBuffer;
    private static float[] vertexBatchData;
    private static long vertexBatchAddress;
    private static int vertexBatchCount;
    private static boolean vertexBatchActive;
    private static boolean vertexBatchUnavailable;

    private static boolean prepareVertexBatch() {
        if (vertexBatchBuffer != null) return true;
        if (vertexBatchUnavailable) return false;
        try {
            float[] data = new float[VERTEX_BATCH_CAPACITY * 5];
            FloatBuffer buffer = ByteBuffer.allocateDirect(VERTEX_BATCH_CAPACITY * 5 * 4)
                    .order(ByteOrder.nativeOrder()).asFloatBuffer();
            long address = MemoryUtil.getAddress(buffer);
            if (address == 0L) {
                vertexBatchUnavailable = true;
                return false;
            }
            vertexBatchData = data;
            vertexBatchBuffer = buffer;
            vertexBatchAddress = address;
            return true;
        } catch (Throwable unavailable) {
            // An unavailable direct address must retain the original vertex path.
            vertexBatchUnavailable = true;
            return false;
        }
    }

    // Wire format shared with nglSubmitCommands in lwjgl.js. One opcode,
    // followed by the original scalar arguments. No objects per command.
    private static final int CMD_VERTEX = 1;
    private static final int CMD_BEGIN = 2;
    private static final int CMD_END = 3;
    private static final int CMD_COLOR4 = 4;
    private static final int CMD_COLOR3 = 5;
    private static final int CMD_ENABLE = 6;
    private static final int CMD_DISABLE = 7;
    private static final int CMD_BIND_TEXTURE = 8;
    private static final int CMD_BLEND_FUNC = 9;
    private static final int CMD_PUSH_MATRIX = 10;
    private static final int CMD_POP_MATRIX = 11;
    private static final int CMD_TRANSLATE = 12;
    private static final int CMD_ROTATE = 13;
    private static final int CMD_SCALE = 14;
    private static final int CMD_CALL_LIST = 15;
    private static final int CMD_ALPHA_FUNC = 16;
    private static final int CMD_COLOR_MASK = 17;
    private static final int CMD_LINE_WIDTH = 18;

    // The browser consumes only the used prefix synchronously. Doubles represent
    // both every Java int (texture/list IDs included) and every float exactly.
    private static double[] commands;
    private static int commandSize;
    private static boolean recording;
    private static boolean commandsUnavailable;

    private static boolean prepareCommands() {
        if (commands != null) return true;
        if (commandsUnavailable) return false;
        try {
            commands = new double[8192];
            return true;
        } catch (OutOfMemoryError unavailable) {
            commandsUnavailable = true;
            return false;
        }
    }

    static void flushCommands() {
        int count = commandSize;
        if (count == 0) return;
        commandSize = 0;
        nglSubmitCommands(commands, count);
    }
    static native void nglSubmitCommands(double[] data, int count);

    // A capacity flush can fall inside a primitive. Send complete commands
    // without injecting an End or changing current color / texture coordinates.
    private static int reserve(int opcode, int args) {
        if (commandSize + args + 1 > commands.length) flushCommands();
        int offset = commandSize;
        commands[offset] = opcode;
        commandSize = offset + 1 + args;
        return offset + 1;
    }

    private static void recordVertex(float x, float y, float z) {
        int i = reserve(CMD_VERTEX, 5);
        double[] data = commands;
        data[i] = x;
        data[i + 1] = y;
        data[i + 2] = z;
        data[i + 3] = currentTexCoordS;
        data[i + 4] = currentTexCoordT;
    }

    private static void flushVertexBatch() {
        // Every operation outside the command set is an ordering barrier.
        if (commandSize != 0) flushCommands();
        int count = vertexBatchCount;
        if (count == 0) return;
        if (count == 1) {
            // One-vertex messages preserve batch accounting with five floats.
            float[] data = vertexBatchData;
            nglAppendVertexSingle(data[0], data[1], data[2], data[3], data[4], 0L);
        } else if (count == 2) {
            // Two-vertex messages retain one native call without a NIO copy.
            float[] data = vertexBatchData;
            nglAppendVertexPair(
                    data[0], data[1], data[2], data[3], data[4],
                    data[5], data[6], data[7], data[8], data[9], 0L);
        } else if (count == 4) {
            // Four-vertex messages need no NIO copy or shared-memory read.
            // Values already have Java float precision in the reused array.
            float[] data = vertexBatchData;
            nglAppendVertexQuad(
                    data[0], data[1], data[2], data[3], data[4],
                    data[5], data[6], data[7], data[8], data[9],
                    data[10], data[11], data[12], data[13], data[14],
                    data[15], data[16], data[17], data[18], data[19], 0L);
        } else {
            // All other counts retain the bounded direct-memory transport.
            ((Buffer) vertexBatchBuffer).position(0);
            vertexBatchBuffer.put(vertexBatchData, 0, count * 5);
            ((Buffer) vertexBatchBuffer).position(0);
            nglAppendVertexBatch(vertexBatchAddress, count, 0L);
        }
        vertexBatchCount = 0;
    }

    private static void appendVertexBatch(float x, float y, float z) {
        int offset = vertexBatchCount * 5;
        float[] data = vertexBatchData;
        data[offset] = x;
        data[offset + 1] = y;
        data[offset + 2] = z;
        data[offset + 3] = currentTexCoordS;
        data[offset + 4] = currentTexCoordT;
        vertexBatchCount++;
        if (vertexBatchCount == VERTEX_BATCH_CAPACITY) flushVertexBatch();
    }
    static native void nglAppendVertexBatch(long address, int count, long functionPointer);
    static native void nglAppendVertexSingle(
            float x0, float y0, float z0, float s0, float t0, long functionPointer);
    static native void nglAppendVertexPair(
            float x0, float y0, float z0, float s0, float t0,
            float x1, float y1, float z1, float s1, float t1, long functionPointer);
    static native void nglAppendVertexQuad(
            float x0, float y0, float z0, float s0, float t0,
            float x1, float y1, float z1, float s1, float t1,
            float x2, float y2, float z2, float s2, float t2,
            float x3, float y3, float z3, float s3, float t3, long functionPointer);

    private GL11() {}

    private static long addr(Buffer buf) {
        if (buf == null) {
            return 0L;
        }
        long base = MemoryUtil.getAddress(buf);
        if (base == 0L) {
            return 0L;
        }
        int pos = buf.position();
        if (buf instanceof ByteBuffer) {
            return base + pos;
        }
        if (buf instanceof IntBuffer || buf instanceof FloatBuffer) {
            return base + (((long) pos) << 2);
        }
        return base;
    }

    private static IntBuffer newIntBuffer(int count) {
        return ByteBuffer.allocateDirect(Math.max(1, count) * 4).order(ByteOrder.nativeOrder()).asIntBuffer();
    }

    private static boolean isSupportedTexParameterName(int pname) {
        switch (pname) {
            case 10240: // GL_TEXTURE_MAG_FILTER
            case 10241: // GL_TEXTURE_MIN_FILTER
            case 10242: // GL_TEXTURE_WRAP_S
            case 10243: // GL_TEXTURE_WRAP_T
            case 33169: // GL_GENERATE_MIPMAP
                return true;
            default:
                return false;
        }
    }

    private static String textureParameterName(int pname) {
        switch (pname) {
            case 10240:
                return "GL_TEXTURE_MAG_FILTER";
            case 10241:
                return "GL_TEXTURE_MIN_FILTER";
            case 10242:
                return "GL_TEXTURE_WRAP_S";
            case 10243:
                return "GL_TEXTURE_WRAP_T";
            case 33082:
                return "GL_TEXTURE_MIN_LOD";
            case 33083:
                return "GL_TEXTURE_MAX_LOD";
            case 33084:
                return "GL_TEXTURE_BASE_LEVEL";
            case 33085:
                return "GL_TEXTURE_MAX_LEVEL";
            case 33169:
                return "GL_GENERATE_MIPMAP";
            default:
                return "0x" + Integer.toHexString(pname);
        }
    }

    private static void logSkippedTexParameter(int target, int pname, int param) {
        String key = target + ":" + pname + ":" + param;
        if (skippedTexParameterCalls.add(key)) {
            System.out.println(
                    "Bridge GL11.glTexParameteri skip target="
                            + target
                            + " pname="
                            + textureParameterName(pname)
                            + " ("
                            + pname
                            + ") param="
                            + param);
        }
    }

    public static void glAlphaFunc(int p0, float p1) {
        if (recording) {
            int i = reserve(CMD_ALPHA_FUNC, 2);
            commands[i] = p0; commands[i + 1] = p1;
            return;
        }
        flushVertexBatch();
        nglAlphaFunc(p0, p1, 0L);
    }
    static native void nglAlphaFunc(int p0, float p1, long p2);

    public static void glArrayElement(int p0) {}

    public static void glBegin(int p0) {
        if (recording) {
            commands[reserve(CMD_BEGIN, 1)] = p0;
            return;
        }
        flushVertexBatch();
        // The fallback still negotiates vertex transport per primitive.
        boolean requested = nglBegin(p0, 0L);
        vertexBatchActive = requested && !compilingList && prepareVertexBatch();
    }
    static native boolean nglBegin(int p0, long p1);

    public static void glBindTexture(int p0, int p1) {
        if (recording) {
            int i = reserve(CMD_BIND_TEXTURE, 2);
            commands[i] = p0; commands[i + 1] = p1;
            return;
        }
        flushVertexBatch();
        nglBindTexture(p0, p1, 0L);
    }
    static native void nglBindTexture(int p0, int p1, long p2);

    public static void glBlendFunc(int p0, int p1) {
        if (recording) {
            int i = reserve(CMD_BLEND_FUNC, 2);
            commands[i] = p0; commands[i + 1] = p1;
            return;
        }
        flushVertexBatch();
        nglBlendFunc(p0, p1, 0L);
    }
    static native void nglBlendFunc(int p0, int p1, long p2);

    public static void glCallList(int p0) {
        if (recording) {
            commands[reserve(CMD_CALL_LIST, 1)] = p0;
            return;
        }
        flushVertexBatch();
        // Lists may contain their own Begin/End. Resume batching only after a
        // fresh Java Begin handshake; scalar calls retain permissive legacy behavior.
        vertexBatchActive = false;
        nglCallList(p0, 0L);
    }
    static native void nglCallList(int p0, long p1);

    public static void glClear(int p0) {
        flushVertexBatch();
        // Negotiate once at the existing clear boundary. Older JS bridges
        // and disabled batching keep the scalar / per-primitive paths.
        recording = nglClear(p0, 0L) && !compilingList && prepareCommands();
    }
    static native boolean nglClear(int p0, long p1);

    public static void glClearColor(float p0, float p1, float p2, float p3) { flushVertexBatch(); nglClearColor(p0, p1, p2, p3, 0L); }
    static native void nglClearColor(float p0, float p1, float p2, float p3, long p4);

    public static void glColor3d(double p0, double p1, double p2) { glColor3f((float) p0, (float) p1, (float) p2); }

    public static void glColor3f(float p0, float p1, float p2) {
        if (recording) {
            int i = reserve(CMD_COLOR3, 3);
            commands[i] = p0; commands[i + 1] = p1; commands[i + 2] = p2;
            return;
        }
        flushVertexBatch();
        nglColor3f(p0, p1, p2, 0L);
    }
    static native void nglColor3f(float p0, float p1, float p2, long p3);

    public static void glColor3ub(byte p0, byte p1, byte p2) { glColor4ub(p0, p1, p2, (byte) 255); }

    public static void glColor4f(float p0, float p1, float p2, float p3) {
        if (recording) {
            int i = reserve(CMD_COLOR4, 4);
            commands[i] = p0; commands[i + 1] = p1; commands[i + 2] = p2; commands[i + 3] = p3;
            return;
        }
        flushVertexBatch();
        nglColor4f(p0, p1, p2, p3, 0L);
    }
    static native void nglColor4f(float p0, float p1, float p2, float p3, long p4);

    public static void glColor4ub(byte p0, byte p1, byte p2, byte p3) {
        glColor4f(
                (p0 & 0xFF) / 255.0f,
                (p1 & 0xFF) / 255.0f,
                (p2 & 0xFF) / 255.0f,
                (p3 & 0xFF) / 255.0f);
    }
    static native void nglColor4ub(byte p0, byte p1, byte p2, byte p3, long p4);

    public static void glColorMask(boolean p0, boolean p1, boolean p2, boolean p3) {
        if (!colorMaskLogged) {
            colorMaskLogged = true;
            System.out.println(
                    "Bridge GL11.glColorMask(" + p0 + ", " + p1 + ", " + p2 + ", " + p3 + ")");
        }
        if (recording) {
            commands[reserve(CMD_COLOR_MASK, 1)] =
                    (p0 ? 1 : 0) | (p1 ? 2 : 0) | (p2 ? 4 : 0) | (p3 ? 8 : 0);
            return;
        }
        flushVertexBatch();
        nglColorMask(p0, p1, p2, p3, 0L);
    }
    static native void nglColorMask(boolean p0, boolean p1, boolean p2, boolean p3, long p4);

    public static void glColorPointer(int p0, int p1, FloatBuffer p2) { flushVertexBatch(); nglColorPointer(p0, 5126 /* GL_FLOAT */, p1, addr(p2), 0L); }
    public static void glColorPointer(int p0, int p1, int p2, long p3) { flushVertexBatch(); nglColorPointer(p0, p1, p2, p3, 0L); }
    public static void glColorPointer(int p0, boolean p1, int p2, ByteBuffer p3) { flushVertexBatch(); nglColorPointer(p0, p1 ? 5121 : 5120, p2, addr(p3), 0L); }
    static native void nglColorPointer(int p0, int p1, int p2, long p3, long p4);

    // The browser bridge retains texture objects for the context lifetime.
    // These entry points never released WebGL resources. Avoid maintaining a
    // second, write-only Java registry on every sprite bind.
    public static void glDeleteTextures(int p0) {}
    public static void glDeleteTextures(IntBuffer p0) {}

    public static void glDisable(int p0) {
        if (!disableLogged) {
            disableLogged = true;
            System.out.println("Bridge GL11.glDisable(" + p0 + ")");
        }
        if (recording) {
            commands[reserve(CMD_DISABLE, 1)] = p0;
            return;
        }
        flushVertexBatch();
        nglDisable(p0, 0L);
    }
    static native void nglDisable(int p0, long p1);

    public static void glDisableClientState(int p0) { flushVertexBatch(); nglDisableClientState(p0, 0L); }
    static native void nglDisableClientState(int p0, long p1);

    public static void glDrawArrays(int p0, int p1, int p2) { flushVertexBatch(); nglDrawArrays(p0, p1, p2, 0L); }
    static native void nglDrawArrays(int p0, int p1, int p2, long p3);

    public static void glDrawElements(int p0, IntBuffer p1) {
        if (p1 == null) {
            return;
        }
        glDrawArrays(p0, 0, p1.remaining());
    }

    public static void glEnable(int p0) {
        if (recording) {
            commands[reserve(CMD_ENABLE, 1)] = p0;
            return;
        }
        flushVertexBatch();
        nglEnable(p0, 0L);
    }
    static native void nglEnable(int p0, long p1);

    public static void glEnableClientState(int p0) { flushVertexBatch(); nglEnableClientState(p0, 0L); }
    static native void nglEnableClientState(int p0, long p1);

    public static void glEnd() {
        if (recording) {
            reserve(CMD_END, 0);
            return;
        }
        flushVertexBatch();
        vertexBatchActive = false;
        nglEnd(0L);
    }
    static native void nglEnd(long p0);

    public static void glEndList() { flushVertexBatch();
        vertexBatchActive = false;
        nglEndList(0L);
        if (compilingList) {
            currentTexCoordS = savedListTexCoordS;
            currentTexCoordT = savedListTexCoordT;
            compilingList = false;
            recording = savedListRecording;
            savedListRecording = false;
        }
    }
    static native void nglEndList(long p0);

    public static void glFinish() { flushVertexBatch(); nglFlush(0L); }

    public static void glFlush() { flushVertexBatch(); nglFlush(0L); }
    static native void nglFlush(long p0);

    public static int glGetError() {
        return 0;
    }

    public static int glGenLists(int p0) { flushVertexBatch(); return nglGenLists(p0, 0L); }
    static native int nglGenLists(int p0, long p1);

    public static void glDeleteLists(int p0, int p1) {}

    public static void glGenTextures(IntBuffer p0) { flushVertexBatch();
        if (p0 == null || !p0.hasRemaining()) {
            return;
        }
        int count = p0.remaining();
        long ptr = addr(p0);
        if (ptr != 0L) {
            nglGenTextures(count, ptr, 0L);
            return;
        }
        IntBuffer dup = p0.duplicate();
        while (dup.hasRemaining()) {
            dup.put(nextTextureId++);
        }
    }
    static native void nglGenTextures(int p0, long p1, long p2);

    public static int glGetInteger(int p0) {
        if (!getIntegerLogged) {
            getIntegerLogged = true;
            System.out.println("Bridge GL11.glGetInteger(" + p0 + ")");
        }
        IntBuffer tmp = newIntBuffer(4);
        glGetInteger(p0, tmp);
        return tmp.get(0);
    }

    public static void glGetInteger(int p0, IntBuffer p1) { flushVertexBatch();
        if (p1 == null || !p1.hasRemaining()) {
            return;
        }
        long ptr = addr(p1);
        if (ptr != 0L) {
            nglGetIntegerv(p0, ptr, 0L);
        }
    }
    static native void nglGetIntegerv(int p0, long p1, long p2);

    public static String glGetString(int p0) { flushVertexBatch();
        try {
            String s = nglGetString(p0, 0L);
            return s == null ? "" : s;
        } catch (Throwable ignored) {
            return "";
        }
    }
    static native String nglGetString(int p0, long p1);

    public static void glHint(int p0, int p1) {}

    public static void glLight(int p0, int p1, FloatBuffer p2) { flushVertexBatch();
        long ptr = addr(p2);
        if (ptr != 0L) {
            nglLightfv(p0, p1, ptr, 0L);
        }
    }
    static native void nglLightfv(int p0, int p1, long p2, long p3);

    public static void glLineWidth(float p0) {
        if (recording) {
            commands[reserve(CMD_LINE_WIDTH, 1)] = p0;
            return;
        }
        flushVertexBatch();
        nglLineWidth(p0, 0L);
    }
    static native void nglLineWidth(float p0, long p1);

    public static void glLoadIdentity() { flushVertexBatch();
        if (!loadIdentityLogged) {
            loadIdentityLogged = true;
            System.out.println("Bridge GL11.glLoadIdentity()");
        }
        nglLoadIdentity(0L);
    }
    static native void nglLoadIdentity(long p0);

    public static void glMaterial(int p0, int p1, FloatBuffer p2) {}
    public static void glMateriali(int p0, int p1, int p2) {}
    public static void glColorMaterial(int p0, int p1) {}

    public static void glMatrixMode(int p0) { flushVertexBatch();
        if (!matrixModeLogged) {
            matrixModeLogged = true;
            System.out.println("Bridge GL11.glMatrixMode(" + p0 + ")");
        }
        nglMatrixMode(p0, 0L);
    }
    static native void nglMatrixMode(int p0, long p1);

    public static void glNewList(int p0, int p1) { flushVertexBatch();
        vertexBatchActive = false;
        savedListTexCoordS = currentTexCoordS;
        savedListTexCoordT = currentTexCoordT;
        // A list must only capture scalar calls. Suspend the negotiated
        // transport during compilation, then resume after the native EndList.
        savedListRecording = recording;
        recording = false;
        compilingList = true;
        nglNewList(p0, p1, 0L);
    }
    static native void nglNewList(int p0, int p1, long p2);

    public static void glNormal3f(float p0, float p1, float p2) { flushVertexBatch(); nglNormal3f(p0, p1, p2, 0L); }
    static native void nglNormal3f(float p0, float p1, float p2, long p3);

    public static void glOrtho(double p0, double p1, double p2, double p3, double p4, double p5) { flushVertexBatch(); nglOrtho(p0, p1, p2, p3, p4, p5, 0L); }
    static native void nglOrtho(double p0, double p1, double p2, double p3, double p4, double p5, long p6);

    public static void glPointSize(float p0) { flushVertexBatch(); nglPointSize(p0, 0L); }
    static native void nglPointSize(float p0, long p1);
    public static void glPixelStorei(int p0, int p1) { flushVertexBatch(); nglPixelStorei(p0, p1, 0L); }
    static native void nglPixelStorei(int p0, int p1, long p2);
    public static void glPolygonMode(int p0, int p1) {}
    public static boolean glIsEnabled(int p0) { flushVertexBatch(); return nglIsEnabled(p0, 0L); }
    static native boolean nglIsEnabled(int p0, long p1);

    public static void glPopAttrib() { flushVertexBatch();
        if (!popAttribLogged) {
            popAttribLogged = true;
            System.out.println("Bridge GL11.glPopAttrib()");
        }
        nglPopAttrib(0L);
    }
    static native void nglPopAttrib(long p0);

    public static void glPopMatrix() {
        if (recording) {
            reserve(CMD_POP_MATRIX, 0);
            return;
        }
        flushVertexBatch();
        nglPopMatrix(0L);
    }
    static native void nglPopMatrix(long p0);

    public static void glPushAttrib(int p0) { flushVertexBatch();
        if (!pushAttribLogged) {
            pushAttribLogged = true;
            System.out.println("Bridge GL11.glPushAttrib(" + p0 + ")");
        }
        nglPushAttrib(p0, 0L);
    }
    static native void nglPushAttrib(int p0, long p1);

    public static void glPushMatrix() {
        if (recording) {
            reserve(CMD_PUSH_MATRIX, 0);
            return;
        }
        flushVertexBatch();
        nglPushMatrix(0L);
    }
    static native void nglPushMatrix(long p0);

    public static void glMultMatrix(FloatBuffer p0) { flushVertexBatch();
        long ptr = addr(p0);
        if (ptr != 0L) {
            nglMultMatrixf(ptr, 0L);
        }
    }
    static native void nglMultMatrixf(long p0, long p1);

    public static void glReadPixels(int p0, int p1, int p2, int p3, int p4, int p5, FloatBuffer p6) {
        if (p6 == null) {
            return;
        }
        for (int i = p6.position(); i < p6.limit(); i++) {
            p6.put(i, 0.0f);
        }
    }

    public static void glRotatef(float p0, float p1, float p2, float p3) {
        if (recording) {
            int i = reserve(CMD_ROTATE, 4);
            commands[i] = p0; commands[i + 1] = p1; commands[i + 2] = p2; commands[i + 3] = p3;
            return;
        }
        flushVertexBatch();
        nglRotatef(p0, p1, p2, p3, 0L);
    }
    static native void nglRotatef(float p0, float p1, float p2, float p3, long p4);

    public static void glScalef(float p0, float p1, float p2) {
        if (recording) {
            int i = reserve(CMD_SCALE, 3);
            commands[i] = p0; commands[i + 1] = p1; commands[i + 2] = p2;
            return;
        }
        flushVertexBatch();
        nglScalef(p0, p1, p2, 0L);
    }
    static native void nglScalef(float p0, float p1, float p2, long p3);

    public static void glScissor(int p0, int p1, int p2, int p3) { flushVertexBatch(); nglScissor(p0, p1, p2, p3, 0L); }
    static native void nglScissor(int p0, int p1, int p2, int p3, long p4);

    public static void glShadeModel(int p0) { flushVertexBatch(); nglShadeModel(p0, 0L); }
    static native void nglShadeModel(int p0, long p1);

    public static void glStencilFunc(int p0, int p1, int p2) { flushVertexBatch(); nglStencilFunc(p0, p1, p2, 0L); }
    static native void nglStencilFunc(int p0, int p1, int p2, long p3);
    public static void glStencilOp(int p0, int p1, int p2) { flushVertexBatch(); nglStencilOp(p0, p1, p2, 0L); }
    static native void nglStencilOp(int p0, int p1, int p2, long p3);

    // Texture coordinates are current fixed-function state. Keep them on the
    // Java side and send them together with each vertex, cutting the hottest
    // CheerpJ JNI path from two native crossings per vertex to one.
    public static void glTexCoord2f(float p0, float p1) {
        currentTexCoordS = p0;
        currentTexCoordT = p1;
    }
    static native void nglTexCoord2f(float p0, float p1, long p2);

    public static void glTexCoordPointer(int p0, int p1, FloatBuffer p2) { flushVertexBatch(); nglTexCoordPointer(p0, 5126 /* GL_FLOAT */, p1, addr(p2), 0L); }
    public static void glTexCoordPointer(int p0, int p1, int p2, long p3) { flushVertexBatch(); nglTexCoordPointer(p0, p1, p2, p3, 0L); }
    static native void nglTexCoordPointer(int p0, int p1, int p2, long p3, long p4);

    public static void glTexEnvf(int p0, int p1, float p2) {}

    public static void glTexImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7, ByteBuffer p8) { flushVertexBatch();
        nglTexImage2D(p0, p1, p2, p3, p4, p5, p6, p7, addr(p8), 0L);
    }
    static native void nglTexImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7, long p8, long p9);

    public static void glTexParameteri(int p0, int p1, int p2) { flushVertexBatch();
        if (!isSupportedTexParameterName(p1)) {
            logSkippedTexParameter(p0, p1, p2);
            return;
        }
        nglTexParameteri(p0, p1, p2, 0L);
    }
    static native void nglTexParameteri(int p0, int p1, int p2, long p3);

    public static void glCopyTexImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7) { flushVertexBatch();
        nglCopyTexImage2D(p0, p1, p2, p3, p4, p5, p6, p7, 0L);
    }
    static native void nglCopyTexImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7, long p8);

    public static void glTexSubImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7, ByteBuffer p8) { flushVertexBatch();
        nglTexSubImage2D(p0, p1, p2, p3, p4, p5, p6, p7, addr(p8), 0L);
    }
    static native void nglTexSubImage2D(int p0, int p1, int p2, int p3, int p4, int p5, int p6, int p7, long p8, long p9);

    public static void glTranslated(double p0, double p1, double p2) { glTranslatef((float) p0, (float) p1, (float) p2); }

    public static void glTranslatef(float p0, float p1, float p2) {
        if (recording) {
            int i = reserve(CMD_TRANSLATE, 3);
            commands[i] = p0; commands[i + 1] = p1; commands[i + 2] = p2;
            return;
        }
        flushVertexBatch();
        nglTranslatef(p0, p1, p2, 0L);
    }
    static native void nglTranslatef(float p0, float p1, float p2, long p3);

    public static void glVertex2f(float p0, float p1) {
        if (recording) recordVertex(p0, p1, 0.0f);
        else if (vertexBatchActive) appendVertexBatch(p0, p1, 0.0f);
        else nglVertex3fTexCoord(p0, p1, 0.0f, currentTexCoordS, currentTexCoordT, 0L);
    }
    static native void nglVertex2f(float p0, float p1, long p2);

    public static void glVertex3d(double p0, double p1, double p2) { glVertex3f((float) p0, (float) p1, (float) p2); }

    public static void glVertex3f(float p0, float p1, float p2) {
        if (recording) recordVertex(p0, p1, p2);
        else if (vertexBatchActive) appendVertexBatch(p0, p1, p2);
        else nglVertex3fTexCoord(p0, p1, p2, currentTexCoordS, currentTexCoordT, 0L);
    }
    static native void nglVertex3f(float p0, float p1, float p2, long p3);
    static native void nglVertex3fTexCoord(float p0, float p1, float p2, float p3, float p4, long p5);

    public static void glVertexPointer(int p0, int p1, FloatBuffer p2) { flushVertexBatch(); nglVertexPointer(p0, 5126 /* GL_FLOAT */, p1, addr(p2), 0L); }
    public static void glVertexPointer(int p0, int p1, IntBuffer p2) { flushVertexBatch(); nglVertexPointer(p0, 5124 /* GL_INT */, p1, addr(p2), 0L); }
    public static void glVertexPointer(int p0, int p1, int p2, long p3) { flushVertexBatch(); nglVertexPointer(p0, p1, p2, p3, 0L); }
    static native void nglVertexPointer(int p0, int p1, int p2, long p3, long p4);

    public static void glInterleavedArrays(int p0, int p1, FloatBuffer p2) {}

    public static void glViewport(int p0, int p1, int p2, int p3) { flushVertexBatch();
        if (!viewportLogged) {
            viewportLogged = true;
            System.out.println(
                    "Bridge GL11.glViewport("
                            + p0
                            + ", "
                            + p1
                            + ", "
                            + p2
                            + ", "
                            + p3
                            + ")");
        }
        nglViewport(p0, p1, p2, p3, 0L);
    }
    static native void nglViewport(int p0, int p1, int p2, int p3, long p4);
}
