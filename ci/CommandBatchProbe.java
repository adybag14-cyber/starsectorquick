package org.lwjgl.opengl;

import java.io.PrintWriter;
import java.util.Arrays;

// The test driver replaces native declarations only. Let the real Java encoder
// produce a trace for the JS verifier, without a second copy of the protocol.
public final class CommandBatchProbe {
    static boolean batched;
    private static PrintWriter out;
    private static double[] storage;

    static void record(String name, Object... args) {
        out.print(name);
        for (Object value : args) {
            out.print(" " + (value instanceof Boolean ? value : ((Number) value).doubleValue()));
        }
        out.println();
    }

    static void submit(double[] data, int count) {
        if (!batched || count < 1 || count > data.length || data.length != 8192 ||
                (storage != null && storage != data)) throw new AssertionError("command storage");
        storage = data;
        out.print("batch");
        for (int i = 0; i < count; i++) out.print(" " + data[i]);
        out.println();
        Arrays.fill(data, Double.NaN);
    }

    private static void render() {
        GL11.glClear(0x4100);
        GL11.glPushMatrix();
        GL11.glTranslatef(-0f, 1f / 3, -100f);
        GL11.glRotatef(40f, 0f, 0f, 1f);
        GL11.glScalef(1f, -1f, 1f);
        GL11.glEnable(0x0be2);
        GL11.glBlendFunc(0x0302, 0x0303);
        GL11.glAlphaFunc(0x0204, 0.3f);
        GL11.glBindTexture(0x0de1, Integer.MAX_VALUE);
        GL11.glPushAttrib(0x4000);
        for (int mask = 0; mask < 16; mask++) {
            GL11.glColorMask((mask & 1) != 0, (mask & 2) != 0, (mask & 4) != 0, (mask & 8) != 0);
            GL11.glLineWidth(mask + .5f);
        }
        GL11.glBegin(7);
        for (int i = 0; i < 4100; i++) {
            if (i % 11 == 0) GL11.glColor4ub((byte) i, (byte) 90, (byte) 33, (byte) 224);
            if (i % 23 == 0) GL11.glColor3f(.1f, .2f, .3f);
            GL11.glTexCoord2f(i / 7f, -0f);
            if (i % 2 == 0) GL11.glVertex2f(i, -i);
            else GL11.glVertex3f(i, -i, Float.MIN_VALUE);
        }
        GL11.glEnd();
        GL11.glPopAttrib();
        GL11.glDisable(0x0be2);
        GL11.glPopMatrix();
        GL11.glCallList(16777217);
        GL11.glIsEnabled(0x0be2);
        GL11.glColor4f(-0f, Float.NaN, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY);
        GL11.glNewList(3, 0x1300);
        GL11.glColorMask(true, false, true, false);
        GL11.glLineWidth(1.25f);
        GL11.glBegin(0);
        GL11.glVertex2f(1, 2);
        GL11.glEnd();
        GL11.glEndList();
        GL11.glCallList(3);
        GL11.glColorMask(false, true, false, true);
        GL11.glLineWidth(1.75f);
        GL11.glBegin(0);
        GL11.glVertex2f(3, 4);
        GL11.glEnd();
        GL11.glClear(0x4000);
        GL11.glBegin(4);
        GL11.glVertex2f(8, 9);
        GL11.glFlush();
        GL11.glVertex2f(1, 2);
        GL11.glVertex2f(3, 4);
        GL11.glEnd();
        GL11.flushCommands();
        GL11.flushCommands();
    }

    public static void main(String[] args) throws Exception {
        try (PrintWriter trace = new PrintWriter(args[0], "UTF-8")) {
            out = trace;
            render();
            out.println("candidate");
            batched = true;
            render();
            if (storage == null || trace.checkError()) throw new AssertionError("missing trace");
        }
    }
}
