// Load the glMatrix library from the same origin to satisfy the page CSP.
const { default: glMatrix } = await import("./gl-matrix-loader.js");

const glCanvas = window.lwjglCanvasElement;
if (!(glCanvas instanceof HTMLCanvasElement)) throw new Error("window.lwjglCanvasElement is not set or is not a canvas");
const glOptions = {
	antialias: false,
	alpha: false,
	preserveDrawingBuffer: false,
	desynchronized: true,
	powerPreference: "high-performance"
};
let presenter = null;
try {
	const {createPresenter} = await import("./lwjgl-presenter.js");
	presenter = await createPresenter(glCanvas, glOptions);
} catch (error) {
	console.warn("Using direct WebGL presentation", error);
}
const glCtx = presenter ? presenter.gl : glCanvas.getContext("webgl2", glOptions);
if(presenter) {
	window.__lwjglRenderSurface = presenter.surface;
	window.__lwjglWorkerPresentationStats = presenter.stats;
}

window.__lwjglGraphicsInfo = (() => {
	if(!glCtx) return null;
	try {
		const extensions = glCtx.getSupportedExtensions() || [];
		return {
			backend: "webgl2",
			version: glCtx.getParameter(glCtx.VERSION),
			shadingLanguageVersion: glCtx.getParameter(glCtx.SHADING_LANGUAGE_VERSION),
			vendor: glCtx.getParameter(glCtx.VENDOR),
			renderer: glCtx.getParameter(glCtx.RENDERER),
			maxTextureSize: glCtx.getParameter(glCtx.MAX_TEXTURE_SIZE),
			maxVertexAttribs: glCtx.getParameter(glCtx.MAX_VERTEX_ATTRIBS),
			maxCombinedTextureUnits: glCtx.getParameter(glCtx.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
			maxDrawBuffers: glCtx.getParameter(glCtx.MAX_DRAW_BUFFERS),
			maxSamples: glCtx.getParameter(glCtx.MAX_SAMPLES),
			extensionCount: extensions.length,
			extensions,
			contextAttributes: glCtx.getContextAttributes()
		};
	} catch(error) {
		return { backend: "webgl2", error: String(error && (error.message || error) || error) };
	}
})();
try { console.log("LWJGLGraphicsInfo: " + JSON.stringify(window.__lwjglGraphicsInfo)); } catch(_) {}
const defaultWindowWidth = 1000;
const defaultWindowHeight = 500;

function getCanvasWidth()
{
	return glCanvas.width || glCanvas.clientWidth || defaultWindowWidth;
}

function getCanvasHeight()
{
	return glCanvas.height || glCanvas.clientHeight || defaultWindowHeight;
}

function warnOnce(cache, key, message)
{
	if(cache.has(key))
		return;
	cache.add(key);
	console.warn(message);
}

var texImageWarnings = new Set();

function getTexelComponentCount(format)
{
	if(format == glCtx.RED || format == 0x1903/*GL_RED*/ || format == 0x1906/*GL_ALPHA*/ || format == 0x1909/*GL_LUMINANCE*/)
		return 1;
	if(format == glCtx.RG || format == 0x8227/*GL_RG*/ || format == 0x190A/*GL_LUMINANCE_ALPHA*/)
		return 2;
	if(format == glCtx.RGB || format == 0x1907/*GL_RGB*/)
		return 3;
	return 4;
}

function buildTextureUploadArray(v, memPtr, width, height, format, type)
{
	if(!memPtr)
		return null;
	var pixelCount = Math.max(0, width * height);
	var comps = getTexelComponentCount(format);
	var ctor = Uint8Array;
	var elementCount = pixelCount * comps;
	if(type == glCtx.UNSIGNED_SHORT || type == glCtx.SHORT)
	{
		ctor = Uint16Array;
	}
	else if(
		type == glCtx.UNSIGNED_SHORT_5_6_5 ||
		type == glCtx.UNSIGNED_SHORT_4_4_4_4 ||
		type == glCtx.UNSIGNED_SHORT_5_5_5_1
	)
	{
		ctor = Uint16Array;
		elementCount = pixelCount;
	}
	else if(type == glCtx.FLOAT)
	{
		ctor = Float32Array;
	}
	else if(type == glCtx.UNSIGNED_INT)
	{
		ctor = Uint32Array;
	}
	try
	{
		return new ctor(v.buffer, Number(memPtr), elementCount);
	}
	catch(err)
	{
		warnOnce(
			texImageWarnings,
			"upload-array-" + type + "-" + format,
			"LWJGL texImage upload array fallback type=" + type + " format=" + format + " ctor=" + ctor.name + " err=" + String(err)
		);
		return new Uint8Array(v.buffer, Number(memPtr));
	}
}

function isLegacyWebGl1TextureFormat(format)
{
	return format == 0x1906/*GL_ALPHA*/ || format == 0x1909/*GL_LUMINANCE*/ || format == 0x190A/*GL_LUMINANCE_ALPHA*/;
}

function expandLegacyTextureDataToRgba(data, width, height, format)
{
	if(data == null)
		return null;
	var pixelCount = Math.max(0, width * height);
	var out = new Uint8Array(pixelCount * 4);
	for(var i=0;i<pixelCount;i++)
	{
		if(format == 0x1906/*GL_ALPHA*/)
		{
			out[i * 4 + 0] = 255;
			out[i * 4 + 1] = 255;
			out[i * 4 + 2] = 255;
			out[i * 4 + 3] = data[i];
		}
		else if(format == 0x1909/*GL_LUMINANCE*/)
		{
			var lum = data[i];
			out[i * 4 + 0] = lum;
			out[i * 4 + 1] = lum;
			out[i * 4 + 2] = lum;
			out[i * 4 + 3] = 255;
		}
		else
		{
			var base = i * 2;
			var l = data[base];
			out[i * 4 + 0] = l;
			out[i * 4 + 1] = l;
			out[i * 4 + 2] = l;
			out[i * 4 + 3] = data[base + 1];
		}
	}
	return out;
}

function expandRgbTextureDataToRgba(data, width, height)
{
	if(data == null)
		return null;
	var pixelCount = Math.max(0, width * height);
	var out = new Uint8Array(pixelCount * 4);
	for(var i=0;i<pixelCount;i++)
	{
		var srcBase = i * 3;
		var dstBase = i * 4;
		out[dstBase + 0] = data[srcBase + 0];
		out[dstBase + 1] = data[srcBase + 1];
		out[dstBase + 2] = data[srcBase + 2];
		out[dstBase + 3] = 255;
	}
	return out;
}

function normalizeTextureUpload(v, memPtr, width, height, internalFormat, format, type)
{
	var result =
	{
		internalFormat: internalFormat,
		format: format,
		type: type,
		data: buildTextureUploadArray(v, memPtr, width, height, format, type)
	};
	if(isLegacyWebGl1TextureFormat(format) && type == glCtx.UNSIGNED_BYTE)
	{
		result.data = expandLegacyTextureDataToRgba(result.data, width, height, format);
		result.internalFormat = glCtx.RGBA;
		result.format = glCtx.RGBA;
		result.type = glCtx.UNSIGNED_BYTE;
		warnOnce(
			texImageWarnings,
			"legacy-format-" + format,
			"LWJGL texImage2D remapping legacy format=" + format + " to RGBA upload for WebGL2 compatibility."
		);
	}
	else if(internalFormat == glCtx.RGBA && format == glCtx.RGB && type == glCtx.UNSIGNED_BYTE)
	{
		result.data = expandRgbTextureDataToRgba(result.data, width, height);
		result.format = glCtx.RGBA;
		result.type = glCtx.UNSIGNED_BYTE;
		warnOnce(
			texImageWarnings,
			"rgba-rgb-upload-" + width + "x" + height,
			"LWJGL texImage2D expanding RGB data to RGBA to satisfy RGBA internalFormat uploads."
		);
	}
	return result;
}

var vertexShaderSrc = `
	attribute vec4 aVertexPosition;
	attribute vec4 aColor;
	attribute vec2 aTexCoord;
	uniform mat4 modelView;
	uniform mat4 projection;
	uniform mat4 textureMatrix;
	uniform float uPointSize;
	varying vec2 vTexCoord;
	varying vec4 vColor;
	void main() {
		gl_Position = projection * modelView * aVertexPosition;
		gl_PointSize = uPointSize;
		vTexCoord = (textureMatrix * vec4(aTexCoord, 0.0, 1.0)).xy;
		vColor = aColor;
	}
`;
// NOTE: Only the default GL_MODULATE texEnv is supported here
var fragmentShaderSrc = `
	precision mediump float;
	uniform float uTextureMask;
	uniform sampler2D uSampler;
	uniform float uAlphaTestEnabled;
	uniform float uAlphaFunc;
	uniform float uAlphaRef;
	varying vec2 vTexCoord;
	varying vec4 vColor;
	bool alphaTestPass(float alpha) {
		if(uAlphaTestEnabled < 0.5) return true;
		if(uAlphaFunc < 512.5) return false;             // GL_NEVER 0x0200
		if(uAlphaFunc < 513.5) return alpha < uAlphaRef; // GL_LESS
		if(uAlphaFunc < 514.5) return abs(alpha - uAlphaRef) <= (1.0 / 255.0); // GL_EQUAL
		if(uAlphaFunc < 515.5) return alpha <= uAlphaRef; // GL_LEQUAL
		if(uAlphaFunc < 516.5) return alpha > uAlphaRef;  // GL_GREATER
		if(uAlphaFunc < 517.5) return abs(alpha - uAlphaRef) > (1.0 / 255.0); // GL_NOTEQUAL
		if(uAlphaFunc < 518.5) return alpha >= uAlphaRef; // GL_GEQUAL
		return true;                                      // GL_ALWAYS 0x0207
	}
	void main() {
		vec4 fragment = vColor;
		if(uTextureMask > 0.5) fragment *= texture2D(uSampler, vTexCoord);
#ifndef LWJGL_NO_ALPHA_TEST
		if(!alphaTestPass(fragment.a)) discard;
#endif
		gl_FragColor = fragment;
	}
`;
var vertexShader = glCtx.createShader(glCtx.VERTEX_SHADER);
glCtx.shaderSource(vertexShader, vertexShaderSrc);
glCtx.compileShader(vertexShader);
function createDrawProgram(fragmentSource)
{
	var fragment = glCtx.createShader(glCtx.FRAGMENT_SHADER);
	glCtx.shaderSource(fragment, fragmentSource);
	glCtx.compileShader(fragment);
	var linked = glCtx.createProgram();
	glCtx.attachShader(linked, vertexShader);
	glCtx.attachShader(linked, fragment);
	// The same VAO is used across both programs.
	glCtx.bindAttribLocation(linked, 0, "aVertexPosition");
	glCtx.bindAttribLocation(linked, 1, "aColor");
	glCtx.bindAttribLocation(linked, 2, "aTexCoord");
	glCtx.linkProgram(linked);
	glCtx.deleteShader(fragment);
	return linked;
}
glCtx.pixelStorei(glCtx.UNPACK_ALIGNMENT, 1);
var program = createDrawProgram(fragmentShaderSrc);
glCtx.useProgram(program);
var vertexBuffer = glCtx.createBuffer();
var colorBuffer = glCtx.createBuffer();
var texCoordBuffer = glCtx.createBuffer();
// WEBGL_QUAD_INDEX_BATCH_V2: WebGL2 has no GL_QUADS. Cache an index buffer that
// expands each legacy 4-vertex quad into two triangles so a whole OpenGL quad
// batch is submitted in one WebGL draw call instead of one call per quad.
var quadIndexBuffer = glCtx.createBuffer();
var quadIndexVertexCapacity = 0;
var vertexPosition = glCtx.getAttribLocation(program, "aVertexPosition");
var colorLocation = glCtx.getAttribLocation(program, "aColor");
var texCoord = glCtx.getAttribLocation(program, "aTexCoord");

// LWJGL_VERTEX_ARRAY_COALESCING_V1_BEGIN
// This bridge owns one default VAO and three linked-program attribute slots.
// Optional experiment: omit ONLY duplicate enable/disable writes. Pointer,
// constant-value, buffer, shader and draw operations are never omitted. Unknown
// indices retain driver validation. Adding another VAO requires extending this
// ownership model (enforced by the regression test), not reusing these shadows.
var vertexArrayEnableShadow = [];
var vertexArrayCacheActive = false;
var vertexArrayStats = { requests: 0, driverWrites: 0, coalesced: 0, invalidations: 0 };
function invalidateVertexArrayState()
{
	vertexArrayEnableShadow.length = 0;
	vertexArrayCacheActive = false;
	vertexArrayStats.invalidations++;
}
function setBridgeVertexArrayEnabled(index, enabled)
{
	vertexArrayStats.requests++;
	var selected = typeof window !== "undefined" && window.__LWJGL_VERTEX_ARRAY_CACHE__ === true;
	var owned = selected && Number.isInteger(index) && index >= 0 &&
		(index === vertexPosition || index === colorLocation || index === texCoord);
	if(!selected && vertexArrayCacheActive) invalidateVertexArrayState();
	if(selected && owned)
	{
		vertexArrayCacheActive = true;
		if(vertexArrayEnableShadow[index] === enabled)
		{
			vertexArrayStats.coalesced++;
			return;
		}
	}
	// Forget before a potentially throwing call; do not cache a rejected write.
	if(owned) vertexArrayEnableShadow[index] = undefined;
	if(enabled) glCtx.enableVertexAttribArray(index);
	else glCtx.disableVertexAttribArray(index);
	vertexArrayStats.driverWrites++;
	if(selected && owned) vertexArrayEnableShadow[index] = enabled;
}
if(typeof window !== "undefined")
{
	window.__lwjglVertexArrayStats = vertexArrayStats;
	window.__lwjglInvalidateVertexArrayState = invalidateVertexArrayState;
}
if(glCtx.canvas && typeof glCtx.canvas.addEventListener === "function")
{
	glCtx.canvas.addEventListener("webglcontextlost", invalidateVertexArrayState);
	glCtx.canvas.addEventListener("webglcontextrestored", invalidateVertexArrayState);
}
// LWJGL_VERTEX_ARRAY_COALESCING_V1_END

function drawUniforms(linked)
{
	return {
		program: linked,
		modelView: glCtx.getUniformLocation(linked, "modelView"),
		projection: glCtx.getUniformLocation(linked, "projection"),
		textureMatrix: glCtx.getUniformLocation(linked, "textureMatrix"),
		pointSize: glCtx.getUniformLocation(linked, "uPointSize"),
		textureMask: glCtx.getUniformLocation(linked, "uTextureMask")
	};
}
var alphaDraw = drawUniforms(program);
var plainProgram = createDrawProgram("#define LWJGL_NO_ALPHA_TEST\n" + fragmentShaderSrc);
var plainDraw = alphaDraw;
if(glCtx.getProgramParameter(plainProgram, glCtx.LINK_STATUS)) plainDraw = drawUniforms(plainProgram);
else glCtx.deleteProgram(plainProgram);
if(window.__lwjglGraphicsInfo) window.__lwjglGraphicsInfo.noAlphaTestProgramLinked = plainDraw !== alphaDraw;
var activeDraw = alphaDraw;
var drawProgramDirty = true;
var mvLocation = activeDraw.modelView;
var projLocation = activeDraw.projection;
var texMatrixLocation = activeDraw.textureMatrix;
var pointSizeLocation = activeDraw.pointSize;
var pointSizeState = 1.0;
var samplerLocation = glCtx.getUniformLocation(program, "uSampler");
var texMaskLocation = activeDraw.textureMask;
var alphaTestEnabledLocation = glCtx.getUniformLocation(program, "uAlphaTestEnabled");
var alphaFuncLocation = glCtx.getUniformLocation(program, "uAlphaFunc");
var alphaRefLocation = glCtx.getUniformLocation(program, "uAlphaRef");
var alphaTestState = { enabled: false, func: 0x0207/*GL_ALWAYS*/, ref: 0.0 };
var alphaTestWarnings = new Set();
var texture2DEnabled = false;
// A sprite may disable texturing and the next one immediately re-enable it.
// Only the value seen at the draw boundary needs to reach the active program.
var appliedTexture2D = false;
var attribStateStack = [];
var attribStateWarnings = new Set();
function syncAlphaTestUniforms()
{
	drawProgramDirty = true;
}
function selectDrawProgram()
{
	var selected = alphaTestState.enabled && alphaTestState.func !== 0x0207 ? alphaDraw : plainDraw;
	if(selected !== activeDraw)
	{
		glCtx.useProgram(selected.program);
		activeDraw = selected;
		mvLocation = selected.modelView;
		projLocation = selected.projection;
		texMatrixLocation = selected.textureMatrix;
		pointSizeLocation = selected.pointSize;
		texMaskLocation = selected.textureMask;
		modelViewMatrixUniformDirty = projMatrixUniformDirty = textureMatrixUniformDirty = true;
		appliedTexture2D = null;
		glCtx.uniform1f(pointSizeLocation, pointSizeState);
	}
	if(appliedTexture2D !== texture2DEnabled)
	{
		glCtx.uniform1f(texMaskLocation, texture2DEnabled ? 1 : 0);
		appliedTexture2D = texture2DEnabled;
	}
	if(selected === alphaDraw)
	{
		glCtx.uniform1f(alphaTestEnabledLocation, alphaTestState.enabled ? 1 : 0);
		glCtx.uniform1f(alphaFuncLocation, alphaTestState.func);
		glCtx.uniform1f(alphaRefLocation, alphaTestState.ref);
	}
	drawProgramDirty = false;
}
function setTexture2DEnabled(enabled)
{
	enabled = !!enabled;
	if(enabled === texture2DEnabled) return;
	texture2DEnabled = enabled;
	drawProgramDirty = true;
}
function getCompatEnableState(cap)
{
	if(cap == 0x0BC0/*GL_ALPHA_TEST*/) return alphaTestState.enabled;
	if(cap == glCtx.TEXTURE_2D || cap == 0x806F/*GL_TEXTURE_3D*/) return texture2DEnabled;
	try {
		if(cap == glCtx.BLEND || cap == glCtx.CULL_FACE || cap == glCtx.DEPTH_TEST || cap == glCtx.SCISSOR_TEST || cap == glCtx.STENCIL_TEST)
			return snapshotExtendedEnableState(cap);
		return glCtx.isEnabled(cap);
	} catch(_) { return false; }
}
function setCompatEnableState(cap, enabled)
{
	if(cap == 0x0BC0/*GL_ALPHA_TEST*/)
	{
		alphaTestState.enabled = !!enabled;
		syncAlphaTestUniforms();
		return;
	}
	if(cap == glCtx.TEXTURE_2D || cap == 0x806F/*GL_TEXTURE_3D*/)
	{
		setTexture2DEnabled(enabled);
		return;
	}
	try { enabled ? glCtx.enable(cap) : glCtx.disable(cap); rememberExtendedEnableState(cap, enabled); } catch(_) {}
}
// LWJGL_COLOR_ATTRIB_SNAPSHOT_CACHE_V1_BEGIN
// Snapshot only the color-buffer values owned by this bridge. Unlike a broad
// context-method wrapper, this adds no call trampoline to every WebGL operation.
// Unknown blend enums/NaNs invalidate the shadow and retain authoritative GL
// queries; nested snapshots own independent arrays. The switch keeps the exact
// query path available for same-campaign, alternating A/B measurements.
var colorAttribShadow = null;
var colorAttribCacheStats = { hits: 0, readbacks: 0 };
if(typeof window !== "undefined") window.__lwjglColorAttribCacheStats = colorAttribCacheStats;
function readColorAttribState()
{
	colorAttribCacheStats.readbacks++;
	return {
		blendSrcRgb: glCtx.getParameter(glCtx.BLEND_SRC_RGB),
		blendDstRgb: glCtx.getParameter(glCtx.BLEND_DST_RGB),
		blendSrcAlpha: glCtx.getParameter(glCtx.BLEND_SRC_ALPHA),
		blendDstAlpha: glCtx.getParameter(glCtx.BLEND_DST_ALPHA),
		colorMask: Array.from(glCtx.getParameter(glCtx.COLOR_WRITEMASK)),
		clearColor: Array.from(glCtx.getParameter(glCtx.COLOR_CLEAR_VALUE))
	};
}
function cloneColorAttribState(state)
{
	return { blendSrcRgb: state.blendSrcRgb, blendDstRgb: state.blendDstRgb,
		blendSrcAlpha: state.blendSrcAlpha, blendDstAlpha: state.blendDstAlpha,
		colorMask: state.colorMask.slice(), clearColor: state.clearColor.slice() };
}
function snapshotColorAttribState()
{
	if(typeof window !== "undefined" && window.__LWJGL_COLOR_ATTRIB_CACHE__ === false)
	{
		colorAttribShadow = null;
		return readColorAttribState();
	}
	if(colorAttribShadow === null) colorAttribShadow = readColorAttribState();
	else colorAttribCacheStats.hits++;
	return cloneColorAttribState(colorAttribShadow);
}
function knownBlendFactor(value)
{
	return Number.isInteger(value) && (value === 0 || value === 1 || (value >= 0x0300 && value <= 0x0307));
}
if(glCtx.canvas && typeof glCtx.canvas.addEventListener === "function")
	glCtx.canvas.addEventListener("webglcontextrestored", function() { colorAttribShadow = null; });
// LWJGL_COLOR_ATTRIB_SNAPSHOT_CACHE_V1_END

// LWJGL_EXTENDED_ATTRIB_SNAPSHOT_CACHE_V1_BEGIN
// Cache authoritative snapshots, not guessed GL normalization. Any potentially
// state-changing bridge write invalidates its group. Restoring a known snapshot
// can seed the group directly. This leaves invalid enum/clamping semantics to GL.
var extendedAttribShadow = { depth: null, viewport: null, stencil: null };
var extendedEnableShadow = Object.create(null);
var extendedAttribStats = { depthHits: 0, depthReads: 0, viewportHits: 0, viewportReads: 0,
	stencilHits: 0, stencilReads: 0, enableHits: 0, enableReads: 0 };
if(typeof window !== "undefined") window.__lwjglExtendedAttribStats = extendedAttribStats;
// LWJGL_DEPTH_STATE_WRITE_THROUGH_V1_BEGIN
// A driver read of DEPTH_WRITEMASK can flush prior drawing. Mirror only the
// three depth values whose writes we own. Keep driver validation for writes,
// and invalidate on unknown values so the next snapshot reads real state.
var depthStateShadow = null;
var depthStateStats = { driverReads: 0, hits: 0, writes: 0, restores: 0, invalidations: 0 };
if(typeof window !== "undefined") window.__lwjglDepthStateStats = depthStateStats;
// On an overloaded renderer, removing all synchronous queries can build a
// queue of frames and increase jitter. Enter after 60 frames averaging at
// least 60 FPS. Exit below 50 FPS, on a 50 ms stall or after three frames
// over 25 ms in that window. User-visible timing resets do not affect this.
var depthPacing = { active: false, last: 0, elapsed: 0, frames: 0, late: 0 };
function depthStateCacheEnabled()
{
	if(typeof window === "undefined") return false;
	var forced = window.__LWJGL_DEPTH_STATE_CACHE__;
	return typeof forced === "boolean" ? forced : depthPacing.active;
}
function observeDepthPacing(now)
{
	var p = depthPacing;
	var automatic = window.__STARSECTOR_RUNTIME_STATE__?.state === "campaign" &&
		typeof window.__LWJGL_DEPTH_STATE_CACHE__ !== "boolean";
	var delta = now - p.last;
	var valid = automatic && p.last > 0 && delta > 0 && delta < 50;
	p.last = automatic ? now : 0;
	var enable = false;
	if(valid)
	{
		p.elapsed += delta;
		p.frames++;
		if(delta > 25) p.late++;
		if(p.late < 3 && p.frames < 60) return;
		enable = p.late < 3 && p.elapsed <= (p.active ? 1200 : 1000);
	}
	p.frames = p.elapsed = p.late = 0;
	if(enable !== p.active)
	{
		p.active = enable;
		invalidateDepthState();
	}
}
function invalidateDepthState()
{
	depthStateShadow = null;
	depthStateStats.invalidations++;
}
function readDepthStateFromDriver()
{
	depthStateStats.driverReads++;
	return { writeMask: glCtx.getParameter(glCtx.DEPTH_WRITEMASK),
		func: glCtx.getParameter(glCtx.DEPTH_FUNC), clearValue: glCtx.getParameter(glCtx.DEPTH_CLEAR_VALUE) };
}
function snapshotDepthState()
{
	if(!depthStateCacheEnabled())
	{
		depthStateShadow = null;
		return readDepthStateFromDriver();
	}
	if(depthStateShadow === null) depthStateShadow = readDepthStateFromDriver();
	else depthStateStats.hits++;
	return { writeMask: depthStateShadow.writeMask, func: depthStateShadow.func, clearValue: depthStateShadow.clearValue };
}
function rememberDepthStateWrite(field, value)
{
	if(depthStateShadow === null) return;
	if(!depthStateCacheEnabled()) { invalidateDepthState(); return; }
	if(field === "writeMask") depthStateShadow.writeMask = !!value;
	else if(field === "func" && Number.isInteger(value) && value >= 0x0200 && value <= 0x0207)
		depthStateShadow.func = value;
	else if(field === "clearValue" && Number.isFinite(value))
		depthStateShadow.clearValue = Math.min(1, Math.max(0, Math.fround(value)));
	else { invalidateDepthState(); return; }
	depthStateStats.writes++;
}
if(typeof window !== "undefined") window.__lwjglInvalidateDepthState = invalidateDepthState;
// LWJGL_DEPTH_STATE_WRITE_THROUGH_V1_END

function extendedAttribCacheEnabled()
{
	return typeof window !== "undefined" && window.__LWJGL_EXTENDED_ATTRIB_CACHE__ === true;
}
function invalidateExtendedAttribState()
{
	extendedAttribShadow.depth = extendedAttribShadow.viewport = extendedAttribShadow.stencil = null;
	extendedEnableShadow = Object.create(null);
	invalidateDepthState();
}
function cloneExtendedAttribState(group, value)
{
	if(group === "viewport") return { box: value.box.slice(), depthRange: value.depthRange.slice() };
	if(group === "depth") return { writeMask: value.writeMask, func: value.func, clearValue: value.clearValue };
	return { func: value.func, ref: value.ref, valueMask: value.valueMask, writeMask: value.writeMask,
		fail: value.fail, depthFail: value.depthFail, depthPass: value.depthPass, clearValue: value.clearValue };
}
function readExtendedAttribState(group)
{
	extendedAttribStats[group + "Reads"]++;
	if(group === "depth") return readDepthStateFromDriver();
	if(group === "viewport") return {
		box: Array.from(glCtx.getParameter(glCtx.VIEWPORT)), depthRange: Array.from(glCtx.getParameter(glCtx.DEPTH_RANGE)) };
	return { func: glCtx.getParameter(glCtx.STENCIL_FUNC), ref: glCtx.getParameter(glCtx.STENCIL_REF),
		valueMask: glCtx.getParameter(glCtx.STENCIL_VALUE_MASK), writeMask: glCtx.getParameter(glCtx.STENCIL_WRITEMASK),
		fail: glCtx.getParameter(glCtx.STENCIL_FAIL), depthFail: glCtx.getParameter(glCtx.STENCIL_PASS_DEPTH_FAIL),
		depthPass: glCtx.getParameter(glCtx.STENCIL_PASS_DEPTH_PASS), clearValue: glCtx.getParameter(glCtx.STENCIL_CLEAR_VALUE) };
}
function snapshotExtendedAttribState(group)
{
	// Keep readExtendedAttribState authoritative for diagnostics and tests.
	if(group === "depth")
	{
		if(depthStateCacheEnabled()) return snapshotDepthState();
		depthStateShadow = null;
	}
	if(!extendedAttribCacheEnabled())
	{
		extendedAttribShadow[group] = null;
		return readExtendedAttribState(group);
	}
	var value = extendedAttribShadow[group];
	if(value === null) value = extendedAttribShadow[group] = readExtendedAttribState(group);
	else extendedAttribStats[group + "Hits"]++;
	return cloneExtendedAttribState(group, value);
}
function snapshotExtendedEnableState(cap)
{
	if(!extendedAttribCacheEnabled())
	{
		delete extendedEnableShadow[cap];
		extendedAttribStats.enableReads++;
		return glCtx.isEnabled(cap);
	}
	if(Object.prototype.hasOwnProperty.call(extendedEnableShadow, cap))
	{
		extendedAttribStats.enableHits++;
		return extendedEnableShadow[cap];
	}
	extendedAttribStats.enableReads++;
	return extendedEnableShadow[cap] = glCtx.isEnabled(cap);
}
function rememberExtendedEnableState(cap, enabled)
{
	// Only capabilities explicitly supported by the native bridge are tracked.
	if(cap == glCtx.BLEND || cap == glCtx.CULL_FACE || cap == glCtx.DEPTH_TEST || cap == glCtx.SCISSOR_TEST || cap == glCtx.STENCIL_TEST)
		extendedEnableShadow[cap] = !!enabled;
}
if(typeof window !== "undefined") window.__lwjglInvalidateExtendedAttribState = invalidateExtendedAttribState;
if(glCtx.canvas && typeof glCtx.canvas.addEventListener === "function")
{
	glCtx.canvas.addEventListener("webglcontextlost", invalidateExtendedAttribState);
	glCtx.canvas.addEventListener("webglcontextrestored", invalidateExtendedAttribState);
}
// LWJGL_EXTENDED_ATTRIB_SNAPSHOT_CACHE_V1_END

function snapshotAttribState(mask)
{
	var state = { mask: mask };
	if(mask & 0x0001/*GL_CURRENT_BIT*/)
	{
		state.current = {
			color: immediateModeData.currentColor.slice(),
			texCoord: immediateModeData.currentTexCoord.slice()
		};
	}
	if(mask & 0x2000/*GL_ENABLE_BIT*/)
	{
		state.enable = {};
		for(const cap of [glCtx.BLEND, glCtx.CULL_FACE, glCtx.DEPTH_TEST, glCtx.SCISSOR_TEST, glCtx.STENCIL_TEST, 0x0BC0/*GL_ALPHA_TEST*/, glCtx.TEXTURE_2D])
			state.enable[cap] = getCompatEnableState(cap);
	}
	// GL_ATTRIB_ENABLE_OWNERSHIP_V1: these groups own their enable flags
	// even when GL_ENABLE_BIT was not requested. Leave every unsaved flag
	// alone, and avoid reading flags twice for the common ALL_ATTRIB_BITS.
	if(!(mask & 0x2000/*GL_ENABLE_BIT*/) && (mask & (0x4000|0x0100|0x0400|0x80000)))
	{
		state.enable = {};
		if(mask & 0x4000/*GL_COLOR_BUFFER_BIT*/)
		{
			state.enable[glCtx.BLEND] = getCompatEnableState(glCtx.BLEND);
			state.enable[0x0BC0/*GL_ALPHA_TEST*/] = getCompatEnableState(0x0BC0);
		}
		if(mask & 0x0100/*GL_DEPTH_BUFFER_BIT*/) state.enable[glCtx.DEPTH_TEST] = getCompatEnableState(glCtx.DEPTH_TEST);
		if(mask & 0x0400/*GL_STENCIL_BUFFER_BIT*/) state.enable[glCtx.STENCIL_TEST] = getCompatEnableState(glCtx.STENCIL_TEST);
		if(mask & 0x80000/*GL_SCISSOR_BIT*/) state.enable[glCtx.SCISSOR_TEST] = getCompatEnableState(glCtx.SCISSOR_TEST);
	}
	if(mask & 0x80000/*GL_SCISSOR_BIT*/)
		state.scissor = Array.from(glCtx.getParameter(glCtx.SCISSOR_BOX));
	if(mask & 0x4000/*GL_COLOR_BUFFER_BIT*/)
	{
		state.color = snapshotColorAttribState();
		state.alpha = { func: alphaTestState.func, ref: alphaTestState.ref };
	}
	if(mask & 0x0100/*GL_DEPTH_BUFFER_BIT*/)
	{
		state.depth = snapshotExtendedAttribState("depth");
	}
	if(mask & 0x0800/*GL_VIEWPORT_BIT*/)
	{
		state.viewport = snapshotExtendedAttribState("viewport");
	}
	if(mask & 0x0400/*GL_STENCIL_BUFFER_BIT*/)
	{
		state.stencil = snapshotExtendedAttribState("stencil");
	}
	if(mask & 0x00040000/*GL_TEXTURE_BIT*/)
	{
		state.texture = { boundTexture2DId: boundTexture2DId };
	}
	return state;
}
function restoreAttribState(state)
{
	if(state.current)
	{
		immediateModeData.currentColor = state.current.color.slice();
		immediateModeData.currentTexCoord = state.current.texCoord.slice();
		applyCurrentColorAttrib();
		if(!texCoordData.enabled)
		{
			setBridgeVertexArrayEnabled(texCoord, false);
			glCtx.vertexAttrib2f(texCoord, immediateModeData.currentTexCoord[0], immediateModeData.currentTexCoord[1]);
		}
	}
	if(state.enable)
	{
		for(const key of Object.keys(state.enable)) setCompatEnableState(Number(key), state.enable[key]);
	}
	if(state.color)
	{
		glCtx.blendFuncSeparate(state.color.blendSrcRgb, state.color.blendDstRgb, state.color.blendSrcAlpha, state.color.blendDstAlpha);
		glCtx.colorMask(...state.color.colorMask);
		glCtx.clearColor(...state.color.clearColor);
		if(colorAttribShadow !== null) colorAttribShadow = cloneColorAttribState(state.color);
	}
	if(state.depth)
	{
		glCtx.depthMask(state.depth.writeMask);
		glCtx.depthFunc(state.depth.func);
		glCtx.clearDepth(state.depth.clearValue);
		depthStateShadow = depthStateCacheEnabled() ? cloneExtendedAttribState("depth", state.depth) : null;
		if(depthStateShadow !== null) depthStateStats.restores++;
		extendedAttribShadow.depth = extendedAttribCacheEnabled() ? cloneExtendedAttribState("depth", state.depth) : null;
	}
	if(state.viewport)
	{
		glCtx.viewport(...state.viewport.box);
		glCtx.depthRange(...state.viewport.depthRange);
		extendedAttribShadow.viewport = extendedAttribCacheEnabled() ? cloneExtendedAttribState("viewport", state.viewport) : null;
	}
	if(state.stencil)
	{
		glCtx.stencilFunc(state.stencil.func, state.stencil.ref, state.stencil.valueMask);
		glCtx.stencilMask(state.stencil.writeMask);
		glCtx.stencilOp(state.stencil.fail, state.stencil.depthFail, state.stencil.depthPass);
		glCtx.clearStencil(state.stencil.clearValue);
		extendedAttribShadow.stencil = extendedAttribCacheEnabled() ? cloneExtendedAttribState("stencil", state.stencil) : null;
	}
	if(state.scissor)
		glCtx.scissor(...state.scissor);
	if(state.texture)
	{
		boundTexture2DId = state.texture.boundTexture2DId;
		glCtx.bindTexture(glCtx.TEXTURE_2D, boundTexture2DId > 0 ? textureObjects[boundTexture2DId] : null);
	}
	// GL_COLOR_BUFFER_BIT owns the alpha comparison function/reference. The
	// alpha-test enable itself is restored above through GL_ENABLE_BIT.
	if(state.alpha)
	{
		alphaTestState.func = state.alpha.func;
		alphaTestState.ref = state.alpha.ref;
		syncAlphaTestUniforms();
	}
}
var vertexData =
{
	enabled: false,
	size: 0,
	type: 0,
	stride: 0,
	pointer: 0,
	buf: null
};
var normalData =
{
	enabled: false,
	size: 0,
	type: 0,
	stride: 0,
	pointer: 0,
	buf: null
};
var colorData =
{
	enabled: false,
	size: 0,
	type: 0,
	stride: 0,
	pointer: 0,
	buf: null
};
var texCoordData =
{
	enabled: false,
	size: 0,
	type: 0,
	stride: 0,
	pointer: 0,
	buf: null
};
var immediateModeData =
{
	mode: 0,
	vertexBuf: new Float32Array(32),
	vertexPos: 0,
	colorBuf: new Float32Array(32),
	colorPos: 0,
	currentColor: [1, 1, 1, 1],
	currentTexCoord: [0, 0],
	texCoordBuf: new Float32Array(32),
	texCoordPos: 0,
	interleavedBuf: new Float32Array(96),
	interleavedPos: 0
};
// WEBGL_IMMEDIATE_INTERLEAVED_V1: immediate mode already captures exactly
// position(3)+color(4)+texcoord(2) per vertex. Keep those nine floats together
// so glEnd performs one WebGL upload instead of three independent uploads.
var immediateInterleavedEnabled = typeof window === "undefined" || window.__LWJGL_IMMEDIATE_INTERLEAVED__ !== false;
// LWJGL_IMMEDIATE_COLOR_ATTRIB_DEFER_V1: glColor inside interleaved glBegin/glEnd
// is already captured per vertex. Defer the generic color attribute until a
// client-array draw actually needs it instead of issuing two WebGL calls here.
var immediateBeginActive = false;
var verboseLog = false;
var strictWebGLValidation = typeof window !== "undefined" && window.__LWJGL_STRICT_WEBGL_VALIDATION__ === true;
var presentationReadbackDiagnostics = typeof window !== "undefined" && window.__LWJGL_PRESENTATION_READBACK_DIAGNOSTICS__ === true;
var compatDrawDiagnosticsEnabled = typeof window !== "undefined" && window.__LWJGL_COMPAT_DRAW_DIAGNOSTICS__ === true;
var compatDrawDiagnostics = { enabled: compatDrawDiagnosticsEnabled, frames: [], currentLargeDraws: [], currentClears: [] };
if(typeof window !== "undefined") window.__lwjglCompatDrawDiagnostics = compatDrawDiagnostics;
// LWJGL_DETAILED_DRAW_TELEMETRY_OPTIN_V1: high-frequency draw/upload counters are diagnostics only. Browser gameplay defaults them off; Node/static verifiers opt in.
var detailedDrawTelemetryEnabled = typeof window === "undefined" || window.__LWJGL_DETAILED_DRAW_TELEMETRY__ === true;
var frameCount = 0;
// LWJGL_FRAME_TIMING_RING_V1: capture frame intervals without allocating or
// sorting in the swap-buffer hot path. Tail/jitter statistics are calculated
// only when the launcher or a verifier explicitly asks for a snapshot.
// Keep the pacing budget in sync with the game's settings.json limit.
// Actual FPS is always measured from completed swap intervals.
var presentationTargetFps = 80;
var presentationStats = {
	swapCount: 0,
	scissorProtectedPresents: 0,
	samples: [],
	lastFramebufferStatus: null,
	lastViewport: null,
	targetFps: presentationTargetFps,
	targetFrameMs: 1000 / presentationTargetFps,
	recentFps: 0,
	recentFrameMs: 0,
	frameSampleCount: 0,
	lastFrameMs: 0,
	frameP50Ms: 0,
	frameP95Ms: 0,
	frameP99Ms: 0,
	frameMinMs: 0,
	frameMaxMs: 0,
	frameJitterStdDevMs: 0,
	frameJitterP95Ms: 0,
	recentLongFrameCount: 0,
	longFrameCount: 0,
	recentDroppedFrameEstimate: 0,
	droppedFrameEstimate: 0,
	legacyDrawCalls: 0,
	webglDrawCalls: 0,
	quadBatches: 0,
	quadQuads: 0,
	quadDrawCallsSaved: 0,
	quadIndexBufferUploads: 0,
	packedListVertices: 0,
	immediateInterleavedDraws: 0,
	immediateInterleavedUploads: 0,
	immediateInterleavedUploadsSaved: 0,
	immediateInterleavedBytes: 0,
	immediatePointerLayoutRefreshes: 0,
	immediateColorAttribDeferredObserved: false,
	detailedDrawTelemetryActive: detailedDrawTelemetryEnabled
};
var recentFrameIntervals = new Float64Array(240);
var recentFrameIntervalCount = 0;
var recentFrameIntervalCursor = 0;
var recentFrameIntervalSum = 0;
var lastPresentationSwapTime = NaN;
function presentationPercentile(sorted, fraction)
{
	if(sorted.length == 0) return 0;
	var index = Math.ceil(fraction * sorted.length) - 1;
	return sorted[Math.max(0, Math.min(sorted.length - 1, index))];
}
function resetPresentationTimingWindow()
{
	recentFrameIntervals.fill(0);
	recentFrameIntervalCount = 0;
	recentFrameIntervalCursor = 0;
	recentFrameIntervalSum = 0;
	lastPresentationSwapTime = NaN;
	presentationStats.recentFps = 0;
	presentationStats.recentFrameMs = 0;
	presentationStats.frameSampleCount = 0;
	presentationStats.lastFrameMs = 0;
	presentationStats.frameP50Ms = 0;
	presentationStats.frameP95Ms = 0;
	presentationStats.frameP99Ms = 0;
	presentationStats.frameMinMs = 0;
	presentationStats.frameMaxMs = 0;
	presentationStats.frameJitterStdDevMs = 0;
	presentationStats.frameJitterP95Ms = 0;
	presentationStats.recentLongFrameCount = 0;
	presentationStats.recentDroppedFrameEstimate = 0;
}
function recordPresentationFrameInterval(swapNow)
{
	if(Number.isFinite(lastPresentationSwapTime))
	{
		var frameInterval = swapNow - lastPresentationSwapTime;
		if(Number.isFinite(frameInterval) && frameInterval >= 0 && frameInterval < 10000)
		{
			if(recentFrameIntervalCount == recentFrameIntervals.length)
				recentFrameIntervalSum -= recentFrameIntervals[recentFrameIntervalCursor];
			else
				recentFrameIntervalCount++;
			recentFrameIntervals[recentFrameIntervalCursor] = frameInterval;
			recentFrameIntervalCursor = (recentFrameIntervalCursor + 1) % recentFrameIntervals.length;
			recentFrameIntervalSum += frameInterval;
			presentationStats.lastFrameMs = frameInterval;
			presentationStats.frameSampleCount = recentFrameIntervalCount;
			presentationStats.recentFrameMs = recentFrameIntervalSum / recentFrameIntervalCount;
			presentationStats.recentFps = recentFrameIntervalSum > 0 ? recentFrameIntervalCount * 1000 / recentFrameIntervalSum : 0;
			if(frameInterval > Math.max(25, presentationStats.targetFrameMs * 1.5)) presentationStats.longFrameCount++;
			presentationStats.droppedFrameEstimate += Math.max(0, Math.round(frameInterval / presentationStats.targetFrameMs) - 1);
		}
	}
	lastPresentationSwapTime = swapNow;
}
function updatePresentationTimingStats()
{
	var count = recentFrameIntervalCount;
	if(count == 0) return presentationStats;
	var intervals = new Array(count);
	var oldest = (recentFrameIntervalCursor - count + recentFrameIntervals.length) % recentFrameIntervals.length;
	var sum = 0;
	for(var i = 0;i < count;i++)
	{
		var interval = recentFrameIntervals[(oldest + i) % recentFrameIntervals.length];
		intervals[i] = interval;
		sum += interval;
	}
	var sorted = intervals.slice().sort(function(a, b) { return a - b; });
	var mean = sum / count;
	var variance = 0;
	var deviations = new Array(count);
	var median = presentationPercentile(sorted, 0.5);
	var recentLongFrames = 0;
	var recentDroppedFrames = 0;
	var longFrameThresholdMs = Math.max(25, presentationStats.targetFrameMs * 1.5);
	for(var j = 0;j < count;j++)
	{
		var delta = intervals[j] - mean;
		variance += delta * delta;
		deviations[j] = Math.abs(intervals[j] - median);
		if(intervals[j] > longFrameThresholdMs) recentLongFrames++;
		recentDroppedFrames += Math.max(0, Math.round(intervals[j] / presentationStats.targetFrameMs) - 1);
	}
	deviations.sort(function(a, b) { return a - b; });
	presentationStats.frameP50Ms = median;
	presentationStats.frameP95Ms = presentationPercentile(sorted, 0.95);
	presentationStats.frameP99Ms = presentationPercentile(sorted, 0.99);
	presentationStats.frameMinMs = sorted[0];
	presentationStats.frameMaxMs = sorted[sorted.length - 1];
	presentationStats.frameJitterStdDevMs = Math.sqrt(variance / count);
	presentationStats.frameJitterP95Ms = presentationPercentile(deviations, 0.95);
	presentationStats.recentLongFrameCount = recentLongFrames;
	presentationStats.recentDroppedFrameEstimate = recentDroppedFrames;
	return presentationStats;
}
// Read-only raw export. Allocation stays outside the per-frame recorder.
function snapshotPresentationIntervals()
{
	var count = recentFrameIntervalCount;
	var oldest = (recentFrameIntervalCursor - count + recentFrameIntervals.length) % recentFrameIntervals.length;
	var values = new Array(count);
	for(var i = 0;i < count;i++) values[i] = recentFrameIntervals[(oldest + i) % recentFrameIntervals.length];
	return { intervalsMs: values, swapCount: presentationStats.swapCount, count: count };
}
if(typeof window !== "undefined")
	{
	window.__lwjglPresentationStats = presentationStats;
	window.__lwjglRefreshPresentationStats = updatePresentationTimingStats;
	window.__lwjglResetPresentationTimingWindow = resetPresentationTimingWindow;
	window.__lwjglSnapshotPresentationIntervals = snapshotPresentationIntervals;
	}
// Set to a non-zero value to stop after a certain number of frames
var frameLimit = 0;
var unsupportedDrawModes = new Set();
var clientArrayWarnings = new Set();
var unsupportedMatrixModes = new Set();
var unsupportedEventTypes = new Set();
var fbWidth = 0;
var fbHeight = 0;
var fbTexture = null;
var mainFb = null;
var depthRb = null;
// NOTE: These initializes to identity
var projMatrixStack = [glMatrix.mat4.create()];
var modelViewMatrixStack = [glMatrix.mat4.create()];
var textureMatrixStack = [glMatrix.mat4.create()];
var curMatrixStack = modelViewMatrixStack;
// The bridge owns each matrix until it is popped. Keep a small free list
// shared by the three stacks and one scratch vector for synchronous transforms.
var freeMatrices = [];
var transformVector = glMatrix.vec3.create();
// LWJGL_MATRIX_STACK_GUARD_V1: OpenGL matrix stacks always retain their base identity matrix.
var matrixStackWarnings = new Set();
function ensureCurMatrixStack()
{
	if(!Array.isArray(curMatrixStack))
		throw new Error("LWJGL current matrix stack is invalid");
	if(curMatrixStack.length === 0)
	{
		warnOnce(
			matrixStackWarnings,
			"matrix-stack-empty-recovery",
			"LWJGL recovered an empty matrix stack with an identity matrix."
		);
		curMatrixStack.push(glMatrix.mat4.create());
	}
	return curMatrixStack;
}
// LWJGL_MATRIX_UNIFORM_DIRTY_CACHE_V1: fixed-function callers commonly issue
// thousands of draws while projection and texture matrices remain unchanged.
// Avoid crossing the WebGL boundary for matrix uniforms until the matching
// compatibility stack actually changes.
var modelViewMatrixUniformDirty = true;
var projMatrixUniformDirty = true;
var textureMatrixUniformDirty = true;
function markCurMatrixUniformDirty()
{
	if(curMatrixStack === modelViewMatrixStack)
		modelViewMatrixUniformDirty = true;
	else if(curMatrixStack === projMatrixStack)
		projMatrixUniformDirty = true;
	else if(curMatrixStack === textureMatrixStack)
		textureMatrixUniformDirty = true;
}
function getCurMatrixTop()
{
	var stack = ensureCurMatrixStack();
	return stack[stack.length - 1];
}
function setCurMatrixTop(m)
{
	var stack = ensureCurMatrixStack();
	stack[stack.length - 1] = m;
	markCurMatrixUniformDirty();
}

// LWJGL_COMPAT_LARGE_DRAW_DIAGNOSTICS_V1: opt-in capture for screen-covering
// fixed-function draws. This is intentionally disabled in production and only
// records a bounded summary instead of copying arbitrary game vertex buffers.
function compatReadScalar(view, offset, type)
{
	if(type == glCtx.FLOAT) return view.getFloat32(offset, true);
	if(type == glCtx.BYTE) return view.getInt8(offset);
	if(type == glCtx.UNSIGNED_BYTE) return view.getUint8(offset);
	if(type == glCtx.SHORT) return view.getInt16(offset, true);
	if(type == glCtx.UNSIGNED_SHORT) return view.getUint16(offset, true);
	if(type == 0x1404/*GL_INT*/) return view.getInt32(offset, true);
	if(type == 0x1405/*GL_UNSIGNED_INT*/) return view.getUint32(offset, true);
	if(type == 0x140A/*GL_DOUBLE*/) return view.getFloat64(offset, true);
	return NaN;
}
function compatNormalizeTextureComponent(value, type)
{
	if(type == glCtx.UNSIGNED_BYTE) return value / 255;
	if(type == glCtx.BYTE) return Math.max(-1, value / 127);
	if(type == glCtx.UNSIGNED_SHORT) return value / 65535;
	if(type == glCtx.SHORT) return Math.max(-1, value / 32767);
	if(type == glCtx.UNSIGNED_INT) return value / 4294967295;
	if(type == glCtx.FLOAT) return value;
	return NaN;
}
function compatSummarizeTextureUpload(data, width, height, format, type)
{
	var summary = {
		width, height, format, type,
		dataNull: data == null,
		dataLength: data ? data.length : 0,
		dataType: data && data.constructor ? data.constructor.name : null
	};
	if(data == null || !data.length || width <= 0 || height <= 0) return summary;
	if(type == glCtx.UNSIGNED_SHORT_5_6_5 || type == glCtx.UNSIGNED_SHORT_4_4_4_4 || type == glCtx.UNSIGNED_SHORT_5_5_5_1)
	{
		summary.packed = true;
		summary.firstValues = Array.from(data.subarray(0, Math.min(8, data.length)));
		return summary;
	}
	var components = getTexelComponentCount(format);
	var pixelCount = Math.min(Math.max(0, width * height), Math.floor(data.length / components));
	var sampleCount = Math.min(pixelCount, 2048);
	if(sampleCount <= 0) return summary;
	var sums = [0, 0, 0, 0];
	var nearWhite = 0, nearBlack = 0, transparent = 0;
	var firstPixel = null;
	for(var i=0;i<sampleCount;i++)
	{
		var pixelIndex = Math.min(pixelCount - 1, Math.floor(i * pixelCount / sampleCount));
		var base = pixelIndex * components;
		var rgba = [0, 0, 0, 1];
		for(var c=0;c<components && c<4;c++)
			rgba[c] = compatNormalizeTextureComponent(data[base + c], type);
		if(components == 1) rgba[1] = rgba[2] = rgba[0];
		if(components == 2) rgba[2] = rgba[0];
		if(!firstPixel) firstPixel = rgba.slice();
		for(var channel=0;channel<4;channel++) sums[channel] += rgba[channel];
		if(rgba[0] >= 0.97 && rgba[1] >= 0.97 && rgba[2] >= 0.97) nearWhite++;
		if(rgba[0] <= 0.03 && rgba[1] <= 0.03 && rgba[2] <= 0.03) nearBlack++;
		if(rgba[3] <= 0.03) transparent++;
	}
	summary.components = components;
	summary.sampleCount = sampleCount;
	summary.firstPixel = firstPixel;
	summary.meanRgba = sums.map(function(sum) { return sum / sampleCount; });
	summary.nearWhiteRatio = nearWhite / sampleCount;
	summary.nearBlackRatio = nearBlack / sampleCount;
	summary.transparentRatio = transparent / sampleCount;
	return summary;
}
function compatSnapshotTextureDebugInfo(id)
{
	var info = textureDebugInfo[id];
	if(!info) return null;
	return {
		id: info.id,
		fullUploadCount: info.fullUploadCount || 0,
		subUploadCount: info.subUploadCount || 0,
		copyUploadCount: info.copyUploadCount || 0,
		lastFullUpload: info.lastFullUpload || null,
		lastSubUpload: info.lastSubUpload || null,
		lastCopyUpload: info.lastCopyUpload || null
	};
}
function compatProjectedBounds(readPosition, count)
{
	if(count < 3 || count > 64) return null;
	var mv = modelViewMatrixStack[modelViewMatrixStack.length - 1];
	var proj = projMatrixStack[projMatrixStack.length - 1];
	var objectPos = glMatrix.vec4.create();
	var eyePos = glMatrix.vec4.create();
	var clipPos = glMatrix.vec4.create();
	var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for(var i=0;i<count;i++)
	{
		var pos = readPosition(i);
		if(!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return null;
		objectPos[0] = pos[0]; objectPos[1] = pos[1]; objectPos[2] = Number.isFinite(pos[2]) ? pos[2] : 0; objectPos[3] = 1;
		glMatrix.vec4.transformMat4(eyePos, objectPos, mv);
		glMatrix.vec4.transformMat4(clipPos, eyePos, proj);
		if(!Number.isFinite(clipPos[3]) || Math.abs(clipPos[3]) < 1e-8) return null;
		var x = clipPos[0] / clipPos[3];
		var y = clipPos[1] / clipPos[3];
		minX = Math.min(minX, x); minY = Math.min(minY, y);
		maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
	}
	var clippedWidth = Math.max(0, Math.min(1, maxX) - Math.max(-1, minX));
	var clippedHeight = Math.max(0, Math.min(1, maxY) - Math.max(-1, minY));
	return { minX, minY, maxX, maxY, coverage: clippedWidth * clippedHeight / 4 };
}
function compatRecordLargeDraw(source, mode, count, bounds, extra)
{
	if(!bounds || bounds.coverage < 0.45) return;
	var expectedTexture = boundTexture2DId > 0 ? textureObjects[boundTexture2DId] : null;
	var actualTexture = glCtx.getParameter(glCtx.TEXTURE_BINDING_2D);
	var record = {
		source, mode, count,
		bounds,
		texture2DEnabled,
		boundTexture2DId,
		boundTextureExists: boundTexture2DId > 0 && !!textureObjects[boundTexture2DId],
		actualBoundTextureMatches: actualTexture === expectedTexture,
		textureStorageUploadFormat: textureStorageUploadFormat[boundTexture2DId] || null,
		textureDebugInfo: compatSnapshotTextureDebugInfo(boundTexture2DId),
		textureMatrix: Array.from(textureMatrixStack[textureMatrixStack.length - 1]),
		currentColor: immediateModeData.currentColor.slice(),
		blendEnabled: glCtx.isEnabled(glCtx.BLEND),
		blendSrcRgb: glCtx.getParameter(glCtx.BLEND_SRC_RGB),
		blendDstRgb: glCtx.getParameter(glCtx.BLEND_DST_RGB),
		alphaTestEnabled: alphaTestState.enabled,
		viewport: Array.from(glCtx.getParameter(glCtx.VIEWPORT)),
		...extra
	};
	compatDrawDiagnostics.currentLargeDraws.push(record);
	if(compatDrawDiagnostics.currentLargeDraws.length > 96) compatDrawDiagnostics.currentLargeDraws.shift();
}
function compatRecordImmediateDraw(mode, count)
{
	if(!compatDrawDiagnosticsEnabled) return;
	var interleaved = immediateInterleavedEnabled;
	var bounds = compatProjectedBounds(function(i) {
		var base = interleaved ? i * 9 : i * 3;
		var buf = interleaved ? immediateModeData.interleavedBuf : immediateModeData.vertexBuf;
		return [buf[base], buf[base + 1], buf[base + 2]];
	}, count);
	var firstColor = count > 0 ? (interleaved
		? Array.from(immediateModeData.interleavedBuf.subarray(3, 7))
		: Array.from(immediateModeData.colorBuf.subarray(0, 4))) : [];
	var texCoordBounds = null;
	if(count > 0)
	{
		var minS = Infinity, minT = Infinity, maxS = -Infinity, maxT = -Infinity;
		for(var i=0;i<count;i++)
		{
			var texBase = interleaved ? i * 9 + 7 : i * 2;
			var texBuf = interleaved ? immediateModeData.interleavedBuf : immediateModeData.texCoordBuf;
			var s = texBuf[texBase], t = texBuf[texBase + 1];
			if(!Number.isFinite(s) || !Number.isFinite(t)) { texCoordBounds = null; break; }
			minS = Math.min(minS, s); minT = Math.min(minT, t);
			maxS = Math.max(maxS, s); maxT = Math.max(maxT, t);
			texCoordBounds = { minS, minT, maxS, maxT };
		}
	}
	compatRecordLargeDraw('immediate', mode, count, bounds, {
		colorArrayEnabled: true,
		texCoordArrayEnabled: true,
		firstColor,
		texCoordBounds
	});
}
function compatRecordClientDraw(source, v, data, mode, count)
{
	if(!compatDrawDiagnosticsEnabled || !data.enabled || count < 3 || count > 64) return;
	var layout = normalizeLegacyClientArrayLayout(data.type, data.stride);
	var stride = clientArrayEffectiveStride(data.size, layout.type, layout.stride);
	var componentBytes = clientArrayComponentBytes(layout.type);
	var byteLength = clientArrayByteLength(data.size, layout.type, layout.stride, count);
	if(stride <= 0 || componentBytes <= 0 || byteLength <= 0) return;
	var bytes = data.buf;
	if(bytes == null)
	{
		if(!v || !data.pointer) return;
		bytes = new Uint8Array(v.buffer, Number(data.pointer), byteLength);
	}
	var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	var bounds = compatProjectedBounds(function(i) {
		var base = i * stride;
		return [
			compatReadScalar(view, base, layout.type),
			data.size > 1 ? compatReadScalar(view, base + componentBytes, layout.type) : 0,
			data.size > 2 ? compatReadScalar(view, base + componentBytes * 2, layout.type) : 0
		];
	}, count);
	compatRecordLargeDraw(source, mode, count, bounds, {
		colorArrayEnabled: colorData.enabled,
		texCoordArrayEnabled: texCoordData.enabled,
		vertexType: layout.type,
		vertexSize: data.size,
		vertexStride: stride
	});
}
function compatFinishFrame()
{
	if(!compatDrawDiagnosticsEnabled) return;
	compatDrawDiagnostics.frames.push({
		swap: presentationStats.swapCount,
		largeDraws: compatDrawDiagnostics.currentLargeDraws,
		clears: compatDrawDiagnostics.currentClears,
		endState: { texture2DEnabled, boundTexture2DId, currentColor: immediateModeData.currentColor.slice() }
	});
	if(compatDrawDiagnostics.frames.length > 6) compatDrawDiagnostics.frames.shift();
	compatDrawDiagnostics.currentLargeDraws = [];
	compatDrawDiagnostics.currentClears = [];
}

function ensureFramebufferSize()
{
	if(!fbTexture || !mainFb || !depthRb)
		return;
	var nextWidth = getCanvasWidth();
	var nextHeight = getCanvasHeight();
	if(nextWidth == fbWidth && nextHeight == fbHeight)
		return;
	fbWidth = nextWidth;
	fbHeight = nextHeight;
	if(presenter)
	{
		if(presenter.surface.width !== nextWidth) presenter.surface.width = nextWidth;
		if(presenter.surface.height !== nextHeight) presenter.surface.height = nextHeight;
	}
	// Resizing the presentation FBO is bridge bookkeeping, not an application
	// texture bind. Preserve the desktop GL binding that Starsector expects to
	// survive the resize; otherwise the next fixed-function quad samples texture
	// zero and the campaign background depends on unrelated draw order.
	var restoreTexture2D = boundTexture2DId > 0 ? textureObjects[boundTexture2DId] : null;
	glCtx.bindTexture(glCtx.TEXTURE_2D, fbTexture);
	glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.NEAREST);
	glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.NEAREST);
	glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.CLAMP_TO_EDGE);
	glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);
	glCtx.texImage2D(glCtx.TEXTURE_2D, 0, glCtx.RGBA, fbWidth, fbHeight, 0, glCtx.RGBA, glCtx.UNSIGNED_BYTE, null);
	glCtx.bindTexture(glCtx.TEXTURE_2D, restoreTexture2D);
	glCtx.bindRenderbuffer(glCtx.RENDERBUFFER, depthRb);
	glCtx.renderbufferStorage(glCtx.RENDERBUFFER, glCtx.DEPTH24_STENCIL8, fbWidth, fbHeight);
	glCtx.bindRenderbuffer(glCtx.RENDERBUFFER, null);
	glCtx.bindFramebuffer(glCtx.READ_FRAMEBUFFER, mainFb);
	glCtx.bindFramebuffer(glCtx.DRAW_FRAMEBUFFER, mainFb);
}
// LWJGL_CLIENT_ARRAY_COMPAT_V1
// Desktop OpenGL permits tightly-packed stride=0 and client array scalar types
// that WebGL2 does not accept in vertexAttribPointer(). Normalize both here.
function clientArrayComponentBytes(type)
{
	if(type == 0 || type == glCtx.FLOAT || type == 0x1404/*GL_INT*/ || type == 0x1405/*GL_UNSIGNED_INT*/) return 4;
	if(type == glCtx.BYTE || type == glCtx.UNSIGNED_BYTE) return 1;
	if(type == glCtx.SHORT || type == glCtx.UNSIGNED_SHORT) return 2;
	if(typeof glCtx.HALF_FLOAT != "undefined" && type == glCtx.HALF_FLOAT) return 2;
	if(type == 0x140A/*GL_DOUBLE*/) return 8;
	return 0;
}
function normalizeLegacyClientArrayLayout(type, stride)
{
	// Old bridge.jar FloatBuffer overloads called ngl*Pointer(size, stride, 0, ...).
	// A zero type means packed GL_FLOAT; an impossible low non-zero enum means
	// the original stride was shifted into the type slot.
	if(type == 0) return { type: glCtx.FLOAT, stride: stride };
	if(stride == 0 && type > 0 && type < 0x1000) return { type: glCtx.FLOAT, stride: type };
	return { type: type, stride: stride };
}
function clientArrayEffectiveStride(size, type, stride)
{
	var layout = normalizeLegacyClientArrayLayout(type, stride);
	type = layout.type;
	stride = layout.stride;
	if(stride > 0) return stride;
	var componentBytes = clientArrayComponentBytes(type);
	return componentBytes > 0 ? size * componentBytes : 0;
}
function clientArrayByteLength(size, type, stride, count)
{
	if(count <= 0) return 0;
	var layout = normalizeLegacyClientArrayLayout(type, stride);
	var effectiveStride = clientArrayEffectiveStride(size, layout.type, layout.stride);
	var componentBytes = clientArrayComponentBytes(layout.type);
	if(effectiveStride <= 0 || componentBytes <= 0) return 0;
	return (count - 1) * effectiveStride + size * componentBytes;
}
function isWebGLClientArrayType(type)
{
	return type == glCtx.BYTE || type == glCtx.UNSIGNED_BYTE ||
		type == glCtx.SHORT || type == glCtx.UNSIGNED_SHORT ||
		type == glCtx.FLOAT ||
		(typeof glCtx.HALF_FLOAT != "undefined" && type == glCtx.HALF_FLOAT);
}
function isIntegerClientArrayType(type)
{
	return type == glCtx.BYTE || type == glCtx.UNSIGNED_BYTE ||
		type == glCtx.SHORT || type == glCtx.UNSIGNED_SHORT ||
		type == 0x1404/*GL_INT*/ || type == 0x1405/*GL_UNSIGNED_INT*/;
}
function convertDesktopClientArrayToFloat(buf, size, type, stride, count, normalizeColor)
{
	var componentBytes = clientArrayComponentBytes(type);
	if(componentBytes <= 0) return null;
	var effectiveStride = clientArrayEffectiveStride(size, type, stride);
	if(effectiveStride <= 0) return null;
	var view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	var out = new Float32Array(size * count);
	for(var i=0;i<count;i++)
	{
		var vertexBase = i * effectiveStride;
		for(var c=0;c<size;c++)
		{
			var off = vertexBase + c * componentBytes;
			if(off + componentBytes > view.byteLength) return null;
			var value;
			if(type == 0x1404/*GL_INT*/)
			{
				value = view.getInt32(off, true);
				if(normalizeColor) value = Math.max(-1, value / 2147483647);
			}
			else if(type == 0x1405/*GL_UNSIGNED_INT*/)
			{
				value = view.getUint32(off, true);
				if(normalizeColor) value = value / 4294967295;
			}
			else if(type == 0x140A/*GL_DOUBLE*/)
				value = view.getFloat64(off, true);
			else
				return null;
			out[i * size + c] = value;
		}
	}
	return out;
}
// LWJGL_IMMEDIATE_POINTER_DIRTY_V1
// Immediate-mode interleaving always uses one fixed 3/4/2-float layout.
// Legacy client uploads are the only other pointer writers, so they mark that
// fixed layout dirty instead of forcing three vertexAttribPointer calls per draw.
var immediatePointerLayoutDirty = true;
function uploadDataImpl(buf, buffer, attributeLocation, size, type, stride, count)
{
	var originalType = type;
	var originalStride = stride;
	var layout = normalizeLegacyClientArrayLayout(type, stride);
	type = layout.type;
	stride = layout.stride;
	if(originalType != type || originalStride != stride)
	{
		warnOnce(clientArrayWarnings, "legacy-layout-" + attributeLocation + "-" + originalType + "-" + originalStride,
			"LWJGL client array repaired legacy layout type=" + originalType + " stride=" + originalStride + " -> type=" + type + " stride=" + stride + " attr=" + attributeLocation);
	}
	var effectiveStride = clientArrayEffectiveStride(size, type, stride);
	if(effectiveStride <= 0)
	{
		warnOnce(clientArrayWarnings, "unknown-type-" + type, "Unsupported LWJGL client array type=" + type);
		return false;
	}
	var normalized = attributeLocation == colorLocation && isIntegerClientArrayType(type);
	var uploadBuf = buf;
	var uploadType = type;
	var uploadStride = stride;
	if(!isWebGLClientArrayType(type))
	{
		uploadBuf = convertDesktopClientArrayToFloat(buf, size, type, stride, count, normalized);
		if(uploadBuf == null)
		{
			warnOnce(clientArrayWarnings, "convert-failed-" + type, "Failed to convert LWJGL client array type=" + type);
			return false;
		}
		warnOnce(clientArrayWarnings, "converted-" + type, "Converted desktop LWJGL client array type=" + type + " to GL_FLOAT");
		uploadType = glCtx.FLOAT;
		uploadStride = 0;
		normalized = false;
	}
	glCtx.bindBuffer(glCtx.ARRAY_BUFFER, buffer);
	glCtx.bufferData(glCtx.ARRAY_BUFFER, uploadBuf, glCtx.STATIC_DRAW);
	glCtx.vertexAttribPointer(attributeLocation, size, uploadType, normalized, uploadStride, 0);
	immediatePointerLayoutDirty = true;
	if(strictWebGLValidation)
	{
		var attribErr = glCtx.getError();
		if(attribErr != glCtx.NO_ERROR)
		{
			warnOnce(clientArrayWarnings, "attrib-error-" + attributeLocation + "-" + uploadType + "-" + uploadStride,
				"LWJGL vertexAttribPointer error=" + attribErr + " attr=" + attributeLocation + " size=" + size + " type=" + uploadType + " stride=" + uploadStride);
			return false;
		}
	}
	setBridgeVertexArrayEnabled(attributeLocation, true);
	return true;
}
// Batched immediate vertices already include color. Client-array draws that
// need the generic attribute set it here from the current color in uploadData.
function applyCurrentColorAttrib()
{
	setBridgeVertexArrayEnabled(colorLocation, false);
	glCtx.vertexAttrib4f(colorLocation,
		immediateModeData.currentColor[0],
		immediateModeData.currentColor[1],
		immediateModeData.currentColor[2],
		immediateModeData.currentColor[3]);
}
function uploadData(v, data, buffer, attributeLocation, count)
{
	if(data.enabled)
	{
		var layout = normalizeLegacyClientArrayLayout(data.type, data.stride);
		var effectiveStride = clientArrayEffectiveStride(data.size, layout.type, layout.stride);
		var byteLength = clientArrayByteLength(data.size, layout.type, layout.stride, count);
		if(effectiveStride <= 0 || byteLength <= 0)
		{
			warnOnce(clientArrayWarnings, "bad-stride-" + data.type, "Unable to determine LWJGL client array stride type=" + data.type + " size=" + data.size);
			return;
		}
		var buf = data.buf;
		if(buf == null)
		{
			assert(v && data.pointer);
			buf = new Uint8Array(v.buffer, data.pointer, byteLength);
		}
		uploadDataImpl(buf, buffer, attributeLocation, data.size, layout.type, layout.stride, count);
	}
	else
	{
		if(attributeLocation == colorLocation)
		{
			applyCurrentColorAttrib();
		}
		else
		{
			setBridgeVertexArrayEnabled(attributeLocation, false);
			if(attributeLocation == texCoord)
				glCtx.vertexAttrib2f(texCoord, 0, 0);
		}
	}
}
function captureData(v, data, count)
{
	var ret = { enabled: data.enabled, size: data.size, type: data.type, stride: data.stride, pointer: 0, buf: null };
	if(data.enabled)
	{
		var layout = normalizeLegacyClientArrayLayout(data.type, data.stride);
		var byteLength = clientArrayByteLength(data.size, layout.type, layout.stride, count);
		if(byteLength <= 0) return ret;
		ret.type = layout.type;
		ret.stride = layout.stride;
		var buf = new Uint8Array(v.buffer, data.pointer, byteLength);
		// Capture the current data
		ret.buf = new Uint8Array(buf);
	}
	return ret;
}
function ensureImmediateArrayCapacity(buf, neededLength)
{
	if(neededLength <= buf.length)
		return buf;
	var nextLength = buf.length > 0 ? buf.length : 32;
	while(nextLength < neededLength)
		nextLength *= 2;
	var nextBuf = new Float32Array(nextLength);
	nextBuf.set(buf);
	return nextBuf;
}
// LWJGL_DISPLAY_LIST_NONFATAL_V1: non-listable legacy calls execute
// immediately, as in desktop GL. Normal vectors are irrelevant to the bridge's
// unlit shader and must not terminate CheerpJ during campaign construction.
var displayListCompatibilityWarnings = new Set();
function checkNoList(list)
{
	if(list != null)
	{
		warnOnce(
			displayListCompatibilityWarnings,
			"immediate-command-during-list",
			"LWJGL executed a non-recorded legacy OpenGL command immediately while compiling a display list."
		);
	}
}
function pushInList(list, args, callee)
{
	// Not an elegant solution, but it works
	// It would be nicer to extract the actual implementation from native interfaces
	// to avoid bringing around the library object
	list.push({f: callee, a: Array.from(args)});
}
// List positions and UVs are fixed at compilation. Color is inherited at
// replay, so every intervening state change must still split the vertex run.
function packDisplayListVertices(list)
{
	var write = 0;
	for(var read = 0; read < list.length;)
	{
		var end = read;
		while(end < list.length && list[end].f === Java_org_lwjgl_opengl_GL11_nglVertex3fTexCoord) end++;
		if(end - read < 8)
		{
			do { list[write++] = list[read++]; } while(read < end);
			continue;
		}
		var vertices = new Float32Array((end - read) * 9);
		for(var pos = 0; read < end; read++, pos += 9)
		{
			var args = list[read].a;
			vertices[pos] = args[1]; vertices[pos + 1] = args[2]; vertices[pos + 2] = args[3];
			vertices[pos + 7] = args[4]; vertices[pos + 8] = args[5];
		}
		list[write++] = { f: replayDisplayListVertices, a: [{ vertices: vertices, color: null }] };
	}
	list.length = write;
}
function replayDisplayListVertices(run)
{
	if(curList) return pushInList(curList, arguments, replayDisplayListVertices);
	var vertices = run.vertices;
	var length = vertices.length;
	if(!immediateInterleavedEnabled)
	{
		for(var i = 0; i < length; i += 9)
			appendImmediateVertex(vertices[i], vertices[i + 1], vertices[i + 2], vertices[i + 7], vertices[i + 8]);
		return;
	}
	var color = immediateModeData.currentColor;
	var previous = run.color;
	if(previous === null || !Object.is(color[0], previous[0]) || !Object.is(color[1], previous[1]) ||
		!Object.is(color[2], previous[2]) || !Object.is(color[3], previous[3]))
	{
		for(var i = 3; i < length; i += 9)
		{
			vertices[i] = color[0]; vertices[i + 1] = color[1];
			vertices[i + 2] = color[2]; vertices[i + 3] = color[3];
		}
		if(previous === null) run.color = color.slice();
		else
		{
			previous[0] = color[0]; previous[1] = color[1];
			previous[2] = color[2]; previous[3] = color[3];
		}
	}
	var pos = immediateModeData.interleavedPos;
	var out = ensureImmediateArrayCapacity(immediateModeData.interleavedBuf, pos + length);
	out.set(vertices, pos);
	immediateModeData.interleavedBuf = out;
	immediateModeData.interleavedPos = pos + length;
	immediateModeData.currentTexCoord[0] = vertices[length - 2];
	immediateModeData.currentTexCoord[1] = vertices[length - 1];
	presentationStats.packedListVertices += length / 9;
}
function callList(listId)
{
	var l = cmdLists[listId];
	if(l == null)
		return;
	for(var i=0;i<l.length;i++)
	{
		var c = l[i];
		c.f.apply(null, c.a);
	}
}
function ensureQuadIndexCapacity(vertexCount)
{
	if(vertexCount <= quadIndexVertexCapacity)
		return;
	// Grow geometrically so varying sprite batches do not reallocate the element
	// buffer every time a slightly larger batch appears.
	var capacity = quadIndexVertexCapacity > 0 ? quadIndexVertexCapacity : 256;
	while(capacity < vertexCount)
		capacity *= 2;
	capacity = Math.ceil(capacity / 4) * 4;
	var quadCount = capacity / 4;
	var indices = new Uint32Array(quadCount * 6);
	for(var q=0;q<quadCount;q++)
	{
		var v = q * 4;
		var i = q * 6;
		indices[i] = v;
		indices[i + 1] = v + 1;
		indices[i + 2] = v + 2;
		indices[i + 3] = v;
		indices[i + 4] = v + 2;
		indices[i + 5] = v + 3;
	}
	glCtx.bindBuffer(glCtx.ELEMENT_ARRAY_BUFFER, quadIndexBuffer);
	glCtx.bufferData(glCtx.ELEMENT_ARRAY_BUFFER, indices, glCtx.STATIC_DRAW);
	quadIndexVertexCapacity = capacity;
	presentationStats.quadIndexBufferUploads++;
}
function drawArraysImpl(mode, first, count)
{
	if(drawProgramDirty) selectDrawProgram();
	// LWJGL_TEXTURE_MATRIX_COMPAT_V1: fixed-function OpenGL transforms texture
	// coordinates independently from model/view and projection coordinates.
	if(modelViewMatrixUniformDirty)
	{
		glCtx.uniformMatrix4fv(mvLocation, false, modelViewMatrixStack[modelViewMatrixStack.length - 1]);
		modelViewMatrixUniformDirty = false;
	}
	if(projMatrixUniformDirty)
	{
		glCtx.uniformMatrix4fv(projLocation, false, projMatrixStack[projMatrixStack.length - 1]);
		projMatrixUniformDirty = false;
	}
	if(textureMatrixUniformDirty)
	{
		glCtx.uniformMatrix4fv(texMatrixLocation, false, textureMatrixStack[textureMatrixStack.length - 1]);
		textureMatrixUniformDirty = false;
	}
	// Client-array upload/capture currently assumes first==0. Preserve that
	// established contract rather than pretending a non-zero base vertex is safe.
	assert(first == 0);
	if(detailedDrawTelemetryEnabled) presentationStats.legacyDrawCalls++;
	if(mode == 7/*QUADS*/ && (count % 4) == 0)
	{
		var quadCount = count / 4;
		if(quadCount <= 1)
		{
			// A single quad already costs one WebGL draw; avoid index-buffer work.
			glCtx.drawArrays(glCtx.TRIANGLE_FAN, 0, count);
			if(detailedDrawTelemetryEnabled) presentationStats.webglDrawCalls++;
		}
		else
		{
			ensureQuadIndexCapacity(count);
			glCtx.bindBuffer(glCtx.ELEMENT_ARRAY_BUFFER, quadIndexBuffer);
			glCtx.drawElements(glCtx.TRIANGLES, quadCount * 6, glCtx.UNSIGNED_INT, 0);
			if(detailedDrawTelemetryEnabled) presentationStats.webglDrawCalls++;
			if(detailedDrawTelemetryEnabled)
			{
				presentationStats.quadBatches++;
				presentationStats.quadQuads += quadCount;
				presentationStats.quadDrawCallsSaved += quadCount - 1;
			}
		}
	}
	else if(mode == 8/*QUAD_STRIP*/)
	{
		glCtx.drawArrays(glCtx.TRIANGLE_STRIP, first, count);
		if(detailedDrawTelemetryEnabled) presentationStats.webglDrawCalls++;
	}
	else if(mode == 9/*POLYGON*/)
	{
		glCtx.drawArrays(glCtx.TRIANGLE_FAN, first, count);
		if(detailedDrawTelemetryEnabled) presentationStats.webglDrawCalls++;
	}
	else if(
		mode == glCtx.POINTS ||
		mode == glCtx.LINES ||
		mode == glCtx.LINE_LOOP ||
		mode == glCtx.LINE_STRIP ||
		mode == glCtx.TRIANGLES ||
		mode == glCtx.TRIANGLE_STRIP ||
		mode == glCtx.TRIANGLE_FAN
	)
	{
		glCtx.drawArrays(mode, first, count);
		if(detailedDrawTelemetryEnabled) presentationStats.webglDrawCalls++;
	}
	else
	{
		warnOnce(unsupportedDrawModes, mode, "Unsupported glDrawArrays mode=" + mode + " first=" + first + " count=" + count);
	}
}
function pushDrawArraysInList(list, v, mode, first, count)
{
	var args = [mode, first, count, captureData(v, vertexData, count), captureData(v, colorData, count), captureData(v, texCoordData, count)];
	list.push({f: drawArraysInList, a: args});
}
function drawArraysInList(mode, first, count, capturedVertexData, capturedColorData, capturedTexCoordData)
{
	compatRecordClientDraw('display-list-client', null, capturedVertexData, mode, count);
	// Upload vertex data
	uploadData(null, capturedVertexData, vertexBuffer, vertexPosition, count);
	// Upload color data
	uploadData(null, capturedColorData, colorBuffer, colorLocation, count);
	// Upload tex coord data
	uploadData(null, capturedTexCoordData, texCoordBuffer, texCoord, count);
	drawArraysImpl(mode, first, count);
}
// Fix the sampler to texture unit 0
glCtx.uniform1i(samplerLocation, 0);
glCtx.uniform1f(pointSizeLocation, pointSizeState);
glCtx.uniform1f(texMaskLocation, 0);
syncAlphaTestUniforms();
var curList = null;
var listBase = 0;
var cmdLists = [null];
// The first null implicitly solves resetting on 0 id
var textureObjects = [null];
var textureGenerateMipmap = [false];
// WebGL2 requires sub-image source formats to be compatible with the base
// texture storage. Desktop GL accepts RGB updates for an RGBA texture, so keep
// the normalized base upload format and expand those updates when necessary.
var textureStorageUploadFormat = [null];
var textureStorageWidth = [0];
var textureStorageHeight = [0];
var textureDebugInfo = [null];
var boundTexture2DId = 0;
// We need to use an FBO as the main target to support copyTexSubImage2D that seems broken otherwise
fbTexture = glCtx.createTexture();
glCtx.bindTexture(glCtx.TEXTURE_2D, fbTexture);
glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.NEAREST);
glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.NEAREST);
glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.CLAMP_TO_EDGE);
glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);
glCtx.texImage2D(glCtx.TEXTURE_2D, 0, glCtx.RGBA, getCanvasWidth(), getCanvasHeight(), 0, glCtx.RGBA, glCtx.UNSIGNED_BYTE, null);
glCtx.bindTexture(glCtx.TEXTURE_2D, null);
mainFb = glCtx.createFramebuffer();
glCtx.bindFramebuffer(glCtx.READ_FRAMEBUFFER, mainFb);
glCtx.bindFramebuffer(glCtx.DRAW_FRAMEBUFFER, mainFb);
glCtx.framebufferTexture2D(glCtx.FRAMEBUFFER, glCtx.COLOR_ATTACHMENT0, glCtx.TEXTURE_2D, fbTexture, 0);
// Add a depth render buffer
depthRb = glCtx.createRenderbuffer();
glCtx.bindRenderbuffer(glCtx.RENDERBUFFER, depthRb);
glCtx.renderbufferStorage(glCtx.RENDERBUFFER, glCtx.DEPTH24_STENCIL8, getCanvasWidth(), getCanvasHeight());
glCtx.framebufferRenderbuffer(glCtx.FRAMEBUFFER, glCtx.DEPTH_STENCIL_ATTACHMENT, glCtx.RENDERBUFFER, depthRb);
ensureFramebufferSize();
// Synthesize a focus event; LWJGL's Linux backend expects X11 focus state.
var eventQueue = [{type:"focus", time: performance.now()}];
var inputStats = {
	domEvents: 0,
	deliveredEvents: 0,
	droppedEvents: 0,
	coalescedMoves: 0,
	queueHighWater: eventQueue.length,
	byType: {}
};
if(typeof window !== "undefined") window.__lwjglInputStats = inputStats;

// LWJGL_DIRECT_INPUT_BRIDGE_V1
var keyboardInputState = {
	down: new Uint8Array(256),
	queue: [],
	current: null,
	repeatEvents: false
};
var mouseInputState = {
	x: 0,
	y: 0,
	dx: 0,
	dy: 0,
	wheel: 0,
	buttons: new Uint8Array(8),
	queue: [],
	current: null,
	inside: true,
	grabbed: false,
	lastX: null,
	lastY: null
};
inputStats.directKeyboardDelivered = 0;
inputStats.directMouseDelivered = 0;
inputStats.keyboardStateQueries = 0;
inputStats.keyboardPressedQueries = 0;
inputStats.mouseButtonQueries = 0;
inputStats.mousePressedQueries = 0;
inputStats.mousePositionQueries = 0;
inputStats.keyboardQueueHighWater = 0;
inputStats.mouseQueueHighWater = 0;
inputStats.keyboardGlobalCaptures = 0;

function inputEventNanos()
{
	return Math.floor(performance.now() * 1000000);
}
function enqueueKeyboardDirect(event)
{
	if(event.repeat && !keyboardInputState.repeatEvents) return;
	if(keyboardInputState.queue.length >= 256)
	{
		keyboardInputState.queue.shift();
		inputStats.droppedEvents++;
	}
	keyboardInputState.queue.push(event);
	inputStats.keyboardQueueHighWater = Math.max(inputStats.keyboardQueueHighWater, keyboardInputState.queue.length);
}
function enqueueMouseDirect(event, coalesceMove)
{
	var queue = mouseInputState.queue;
	if(coalesceMove && queue.length && queue[queue.length - 1].button < 0 && queue[queue.length - 1].wheel === 0)
	{
		queue[queue.length - 1] = event;
		inputStats.coalescedMoves++;
		return;
	}
	if(queue.length >= 256)
	{
		var staleMove = queue.findIndex(e => e.button < 0 && e.wheel === 0);
		if(staleMove >= 0) queue.splice(staleMove, 1);
		else queue.shift();
		inputStats.droppedEvents++;
	}
	queue.push(event);
	inputStats.mouseQueueHighWater = Math.max(inputStats.mouseQueueHighWater, queue.length);
}

// A canvas is not keyboard-focusable by default. Desktop LWJGL always owns a
// focused native window, so make that contract explicit in the browser.
glCanvas.tabIndex = 0;
glCanvas.style.outline = "none";
function focusGameCanvas()
{
	try { glCanvas.focus({preventScroll: true}); }
	catch(_) { try { glCanvas.focus(); } catch(__) {} }
}

function enqueueInputEvent(event, coalesceMove)
{
	inputStats.domEvents++;
	inputStats.byType[event.type] = (inputStats.byType[event.type] || 0) + 1;
	if(coalesceMove && eventQueue.length && eventQueue[eventQueue.length - 1].type === event.type)
	{
		eventQueue[eventQueue.length - 1] = event;
		inputStats.coalescedMoves++;
		return;
	}
	// Do not let pointer motion outrun the emulated X11 consumer and add seconds
	// of input latency. Prefer discarding stale motion over button/key events.
	if(eventQueue.length >= 512)
	{
		var staleMove = eventQueue.findIndex(e => e.type === "mousemove");
		if(staleMove >= 0) eventQueue.splice(staleMove, 1);
		else eventQueue.shift();
		inputStats.droppedEvents++;
	}
	eventQueue.push(event);
	inputStats.queueHighWater = Math.max(inputStats.queueHighWater, eventQueue.length);
}

function convertMousePos(clientX, clientY) {
	const fbWidthNow = getCanvasWidth();
	const fbHeightNow = getCanvasHeight();
	const rect = glCanvas.getBoundingClientRect();
	const clientWidth = Math.max(1, rect.width || glCanvas.clientWidth || fbWidthNow);
	const clientHeight = Math.max(1, rect.height || glCanvas.clientHeight || fbHeightNow);
	return [
		(clientX - rect.left) * fbWidthNow / clientWidth,
		(clientY - rect.top) * fbHeightNow / clientHeight
	];
}

/** Convert from MouseEvent.button to X11 mouse button. */
function convertMouseButton(button) {
	if(button === 0) return 1;
	if(button === 1) return 2;
	if(button === 2) return 3;
	return button + 1;
}

/** If non-null, the game wants relative/pointer-locked mouse input. */
let lockedMousePos = null;

function requestGamePointerLock()
{
	if(!lockedMousePos || document.pointerLockElement === glCanvas) return;
	try {
		const result = glCanvas.requestPointerLock();
		if(result && typeof result.catch === "function") result.catch(() => {});
	} catch(_) {}
}

glCanvas.addEventListener("mousemove", evt => {
	let [x, y] = convertMousePos(evt.clientX, evt.clientY);
	if (lockedMousePos) {
		const rect = glCanvas.getBoundingClientRect();
		const xScale = getCanvasWidth() / Math.max(1, rect.width || glCanvas.clientWidth || getCanvasWidth());
		const yScale = getCanvasHeight() / Math.max(1, rect.height || glCanvas.clientHeight || getCanvasHeight());
		x = lockedMousePos.x = Math.max(0, Math.min(getCanvasWidth() - 1, lockedMousePos.x + evt.movementX * xScale));
		y = lockedMousePos.y = Math.max(0, Math.min(getCanvasHeight() - 1, lockedMousePos.y + evt.movementY * yScale));
	}
	var directX = Math.round(x);
	var directY = Math.round(getCanvasHeight() - 1 - y);
	var directDx = mouseInputState.lastX == null ? 0 : directX - mouseInputState.lastX;
	var directDy = mouseInputState.lastY == null ? 0 : directY - mouseInputState.lastY;
	mouseInputState.lastX = mouseInputState.x = directX;
	mouseInputState.lastY = mouseInputState.y = directY;
	mouseInputState.dx += directDx;
	mouseInputState.dy += directDy;
	enqueueMouseDirect({button:-1, state:false, dx:directDx, dy:directDy, x:directX, y:directY, wheel:0, nanos:inputEventNanos()}, true);
	enqueueInputEvent({ type: "mousemove", x, y, time: performance.now() }, true);
});
function mouseHandler(evt) {
	focusGameCanvas();
	requestGamePointerLock();
	const [x, y] = convertMousePos(evt.clientX, evt.clientY);
	const directX = Math.round(x);
	const directY = Math.round(getCanvasHeight() - 1 - y);
	const directButton = evt.button === 0 ? 0 : (evt.button === 2 ? 1 : (evt.button === 1 ? 2 : evt.button));
	const down = evt.type === "mousedown";
	if(directButton >= 0 && directButton < mouseInputState.buttons.length) mouseInputState.buttons[directButton] = down ? 1 : 0;
	mouseInputState.x = mouseInputState.lastX = directX;
	mouseInputState.y = mouseInputState.lastY = directY;
	enqueueMouseDirect({button:directButton, state:down, dx:0, dy:0, x:directX, y:directY, wheel:0, nanos:inputEventNanos()}, false);
	enqueueInputEvent({ type: evt.type, x, y, button: convertMouseButton(evt.button), time: performance.now() }, false);
	if(evt.type === "mousedown") evt.preventDefault();
}
glCanvas.addEventListener("mousedown", mouseHandler);
glCanvas.addEventListener("mouseup", mouseHandler);
glCanvas.addEventListener("contextmenu", evt => evt.preventDefault());
glCanvas.addEventListener("wheel", evt => {
	focusGameCanvas();
	const [x, y] = convertMousePos(evt.clientX, evt.clientY);
	const button = evt.deltaY < 0 ? 4 : 5;
	const wheel = evt.deltaY < 0 ? 120 : -120;
	const time = performance.now();
	const directX = Math.round(x);
	const directY = Math.round(getCanvasHeight() - 1 - y);
	mouseInputState.wheel += wheel;
	enqueueMouseDirect({button:-1, state:false, dx:0, dy:0, x:directX, y:directY, wheel, nanos:inputEventNanos()}, false);
	enqueueInputEvent({type:"mousedown", x, y, button, time}, false);
	enqueueInputEvent({type:"mouseup", x, y, button, time: time + 0.01}, false);
	evt.preventDefault();
}, {passive:false});
glCanvas.addEventListener("focus", () => enqueueInputEvent({type:"focus", time:performance.now()}, false));
glCanvas.addEventListener("blur", () => enqueueInputEvent({type:"blur", time:performance.now()}, false));
glCanvas.addEventListener("mouseenter", () => { mouseInputState.inside = true; });
glCanvas.addEventListener("mouseleave", () => { mouseInputState.inside = false; });

const x11KeySyms = {
	Escape: 0xff1b, Enter: 0xff0d, Tab: 0xff09, Backspace: 0xff08,
	Insert: 0xff63, Delete: 0xffff, Home: 0xff50, End: 0xff57,
	PageUp: 0xff55, PageDown: 0xff56,
	ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54,
	Shift: 0xffe1, Control: 0xffe3, Alt: 0xffe9, Meta: 0xffe7,
	CapsLock: 0xffe5, NumLock: 0xff7f, ScrollLock: 0xff14, Pause: 0xff13,
	F1: 0xffbe, F2: 0xffbf, F3: 0xffc0, F4: 0xffc1, F5: 0xffc2, F6: 0xffc3,
	F7: 0xffc4, F8: 0xffc5, F9: 0xffc6, F10: 0xffc7, F11: 0xffc8, F12: 0xffc9
};
const lwjglKeyByCode = {
	Escape:1, Digit1:2, Digit2:3, Digit3:4, Digit4:5, Digit5:6, Digit6:7, Digit7:8, Digit8:9, Digit9:10, Digit0:11,
	Minus:12, Equal:13, Backspace:14, Tab:15,
	KeyQ:16, KeyW:17, KeyE:18, KeyR:19, KeyT:20, KeyY:21, KeyU:22, KeyI:23, KeyO:24, KeyP:25,
	BracketLeft:26, BracketRight:27, Enter:28, ControlLeft:29,
	KeyA:30, KeyS:31, KeyD:32, KeyF:33, KeyG:34, KeyH:35, KeyJ:36, KeyK:37, KeyL:38,
	Semicolon:39, Quote:40, Backquote:41, ShiftLeft:42, Backslash:43,
	KeyZ:44, KeyX:45, KeyC:46, KeyV:47, KeyB:48, KeyN:49, KeyM:50,
	Comma:51, Period:52, Slash:53, ShiftRight:54, NumpadMultiply:55, AltLeft:56, Space:57, CapsLock:58,
	F1:59, F2:60, F3:61, F4:62, F5:63, F6:64, F7:65, F8:66, F9:67, F10:68,
	NumLock:69, ScrollLock:70, Numpad7:71, Numpad8:72, Numpad9:73, NumpadSubtract:74,
	Numpad4:75, Numpad5:76, Numpad6:77, NumpadAdd:78, Numpad1:79, Numpad2:80, Numpad3:81,
	Numpad0:82, NumpadDecimal:83, F11:87, F12:88, F13:100, F14:101, F15:102,
	NumpadEnter:156, ControlRight:157, NumpadDivide:181, AltRight:184,
	Home:199, ArrowUp:200, PageUp:201, ArrowLeft:203, ArrowRight:205,
	End:207, ArrowDown:208, PageDown:209, Insert:210, Delete:211,
	MetaLeft:219, MetaRight:220, ContextMenu:221, Pause:197
};
function lwjglKeyForEvent(e)
{
	return lwjglKeyByCode[e.code] || 0;
}
function keySymForEvent(e)
{
	if(x11KeySyms[e.key] !== undefined) return x11KeySyms[e.key];
	if(e.code && /^Key[A-Z]$/.test(e.code)) return e.code.charCodeAt(3) + 32; // X11 lowercase letter keysym
	if(e.code && /^Digit[0-9]$/.test(e.code)) return e.code.charCodeAt(5);
	if(typeof e.key === "string" && e.key.length === 1) return e.key.codePointAt(0);
	return e.keyCode || 0;
}
function modifierMaskForEvent(e)
{
	// X11 ShiftMask=1, ControlMask=4, Mod1Mask(Alt)=8, Mod4Mask(Meta)=64.
	return (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 4 : 0) | (e.altKey ? 8 : 0) | (e.metaKey ? 64 : 0);
}
function shouldCaptureGameKeyboard(e)
{
	if(!glCanvas || !glCanvas.isConnected) return false;
	if(document.activeElement === glCanvas || document.pointerLockElement === glCanvas) return true;
	const active = document.activeElement;
	if(active)
	{
		const tag = String(active.tagName || "").toUpperCase();
		if(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable) return false;
	}
	// Desktop LWJGL owns the native keyboard window even when an in-game panel
	// changes focus. Once Starsector has started, preserve that contract instead
	// of silently dropping shortcuts until the player clicks the canvas again.
	const runtimeState = document.body && document.body.dataset ? String(document.body.dataset.runtimeState || "") : "";
	const gameStarted = !!window.__STARSECTOR_STARTING__ || runtimeState === "running" || runtimeState === "campaign";
	return gameStarted && glCanvas.getClientRects().length > 0;
}
/** @param {KeyboardEvent} e */
function keyHandler(e)
{
	if(!shouldCaptureGameKeyboard(e)) return;
	if(document.activeElement !== glCanvas && document.pointerLockElement !== glCanvas)
	{
		inputStats.keyboardGlobalCaptures++;
	}
	const keySym = keySymForEvent(e);
	const lwjglKey = lwjglKeyForEvent(e);
	const charCode = typeof e.key === "string" && e.key.length === 1 ? e.key.codePointAt(0) : 0;
	const down = e.type === "keydown";
	if(lwjglKey > 0 && lwjglKey < keyboardInputState.down.length) keyboardInputState.down[lwjglKey] = down ? 1 : 0;
	enqueueKeyboardDirect({key:lwjglKey, state:down, charCode, nanos:inputEventNanos(), repeat:!!e.repeat});
	enqueueInputEvent({
		type: e.type,
		keySym,
		keyCode: keySym,
		keyState: modifierMaskForEvent(e),
		charCode,
		time: performance.now(),
		repeat: !!e.repeat
	}, false);
	e.preventDefault();
}
window.addEventListener("keydown", keyHandler, true);
window.addEventListener("keyup", keyHandler, true);

// Direct org.lwjgl.input.Keyboard bridge.
function Java_org_lwjgl_input_Keyboard_nReset()
{
	keyboardInputState.down.fill(0);
	keyboardInputState.queue.length = 0;
	keyboardInputState.current = null;
}
function Java_org_lwjgl_input_Keyboard_nPoll() {}
function Java_org_lwjgl_input_Keyboard_nIsKeyDown(lib, key)
{
	inputStats.keyboardStateQueries++;
	var down = key >= 0 && key < keyboardInputState.down.length && keyboardInputState.down[key] !== 0;
	if(down) inputStats.keyboardPressedQueries++;
	return down;
}
function Java_org_lwjgl_input_Keyboard_nNext()
{
	keyboardInputState.current = keyboardInputState.queue.shift() || null;
	if(keyboardInputState.current) inputStats.directKeyboardDelivered++;
	return keyboardInputState.current != null;
}
function Java_org_lwjgl_input_Keyboard_nGetEventKey() { return keyboardInputState.current ? keyboardInputState.current.key : 0; }
function Java_org_lwjgl_input_Keyboard_nGetEventKeyState() { return !!(keyboardInputState.current && keyboardInputState.current.state); }
function Java_org_lwjgl_input_Keyboard_nGetEventCharacter() { return keyboardInputState.current ? keyboardInputState.current.charCode : 0; }
function Java_org_lwjgl_input_Keyboard_nGetEventNanoseconds() { return keyboardInputState.current ? keyboardInputState.current.nanos : inputEventNanos(); }
function Java_org_lwjgl_input_Keyboard_nIsRepeatEvent() { return !!(keyboardInputState.current && keyboardInputState.current.repeat); }
function Java_org_lwjgl_input_Keyboard_nSetRepeatEvents(lib, enabled) { keyboardInputState.repeatEvents = !!enabled; }

// Direct org.lwjgl.input.Mouse bridge.
function Java_org_lwjgl_input_Mouse_nReset()
{
	mouseInputState.dx = mouseInputState.dy = mouseInputState.wheel = 0;
	mouseInputState.buttons.fill(0);
	mouseInputState.queue.length = 0;
	mouseInputState.current = null;
	mouseInputState.lastX = mouseInputState.lastY = null;
}
function Java_org_lwjgl_input_Mouse_nPoll() {}
function Java_org_lwjgl_input_Mouse_nIsButtonDown(lib, button)
{
	inputStats.mouseButtonQueries++;
	var down = button >= 0 && button < mouseInputState.buttons.length && mouseInputState.buttons[button] !== 0;
	if(down) inputStats.mousePressedQueries++;
	return down;
}
function Java_org_lwjgl_input_Mouse_nNext()
{
	mouseInputState.current = mouseInputState.queue.shift() || null;
	if(mouseInputState.current) inputStats.directMouseDelivered++;
	return mouseInputState.current != null;
}
function Java_org_lwjgl_input_Mouse_nGetEventButton() { return mouseInputState.current ? mouseInputState.current.button : -1; }
function Java_org_lwjgl_input_Mouse_nGetEventButtonState() { return !!(mouseInputState.current && mouseInputState.current.state); }
function Java_org_lwjgl_input_Mouse_nGetEventDX() { return mouseInputState.current ? mouseInputState.current.dx : 0; }
function Java_org_lwjgl_input_Mouse_nGetEventDY() { return mouseInputState.current ? mouseInputState.current.dy : 0; }
function Java_org_lwjgl_input_Mouse_nGetEventX() { return mouseInputState.current ? mouseInputState.current.x : mouseInputState.x; }
function Java_org_lwjgl_input_Mouse_nGetEventY() { return mouseInputState.current ? mouseInputState.current.y : mouseInputState.y; }
function Java_org_lwjgl_input_Mouse_nGetEventDWheel() { return mouseInputState.current ? mouseInputState.current.wheel : 0; }
function Java_org_lwjgl_input_Mouse_nGetEventNanoseconds() { return mouseInputState.current ? mouseInputState.current.nanos : inputEventNanos(); }
function Java_org_lwjgl_input_Mouse_nGetX() { inputStats.mousePositionQueries++; return Math.round(mouseInputState.x); }
function Java_org_lwjgl_input_Mouse_nGetY() { inputStats.mousePositionQueries++; return Math.round(mouseInputState.y); }
function Java_org_lwjgl_input_Mouse_nGetDX() { var value=Math.round(mouseInputState.dx); mouseInputState.dx=0; return value; }
function Java_org_lwjgl_input_Mouse_nGetDY() { var value=Math.round(mouseInputState.dy); mouseInputState.dy=0; return value; }
function Java_org_lwjgl_input_Mouse_nGetDWheel() { var value=Math.round(mouseInputState.wheel); mouseInputState.wheel=0; return value; }
function Java_org_lwjgl_input_Mouse_nSetGrabbed(lib, grabbed)
{
	mouseInputState.grabbed = !!grabbed;
	if(grabbed)
	{
		lockedMousePos = {x:getCanvasWidth()/2, y:getCanvasHeight()/2};
		requestGamePointerLock();
	}
	else
	{
		lockedMousePos = null;
		try { if(document.pointerLockElement === glCanvas) document.exitPointerLock(); } catch(_) {}
	}
}
function Java_org_lwjgl_input_Mouse_nSetCursorPosition(lib, x, y)
{
	mouseInputState.x = mouseInputState.lastX = Number(x) || 0;
	mouseInputState.y = mouseInputState.lastY = Number(y) || 0;
	if(lockedMousePos) lockedMousePos = {x:mouseInputState.x, y:getCanvasHeight()-1-mouseInputState.y};
}
function Java_org_lwjgl_input_Mouse_nIsInsideWindow() { return mouseInputState.inside; }

function Java_org_lwjgl_DefaultSysImplementation_getPointerSize()
{
	return 4;
}

function Java_org_lwjgl_DefaultSysImplementation_getJNIVersion()
{
	return 19;
}

function Java_org_lwjgl_DefaultSysImplementation_setDebug()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nLockAWT()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nUnlockAWT()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_setErrorHandler()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_openDisplay(lib)
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nInternAtom()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nIsXrandrSupported()
{
	return 0;
}

function Java_org_lwjgl_opengl_LinuxDisplay_nIsXF86VidModeSupported()
{
	return 1;
}

function Java_org_lwjgl_opengl_LinuxDisplay_nGetDefaultScreen()
{
	return 0;
}

async function Java_org_lwjgl_opengl_LinuxDisplay_nGetAvailableDisplayModes(lib)
{
	var DisplayMode = await lib.org.lwjgl.opengl.DisplayMode;
	var d = await new DisplayMode(getCanvasWidth(), getCanvasHeight());
	return [d];
}

function Java_org_lwjgl_opengl_LinuxDisplay_nGetCurrentGammaRamp()
{
}

function Java_org_lwjgl_opengl_LinuxPeerInfo_createHandle()
{
}

function Java_org_lwjgl_opengl_GLContext_nLoadOpenGLLibrary()
{
}

function Java_org_lwjgl_opengl_LinuxDisplayPeerInfo_initDefaultPeerInfo()
{
}

function Java_org_lwjgl_opengl_LinuxDisplayPeerInfo_initDrawable()
{
}

function Java_org_lwjgl_opengl_AWTSurfaceLock_createHandle()
{
}

function Java_org_lwjgl_opengl_AWTSurfaceLock_lockAndInitHandle()
{
	return 1;
}

function Java_org_lwjgl_opengl_LinuxAWTGLCanvasPeerInfo_getScreenFromSurfaceInfo()
{
}

function Java_org_lwjgl_opengl_LinuxAWTGLCanvasPeerInfo_nInitHandle()
{
}

function Java_org_lwjgl_opengl_AWTSurfaceLock_nUnlock()
{
}

function Java_org_lwjgl_opengl_LinuxPeerInfo_nGetDrawable()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nCreateWindow()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_mapRaised()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nCreateBlankCursor()
{
}

function Java_org_lwjgl_opengl_LinuxDisplay_nSetTitle()
{
}

function Java_org_lwjgl_opengl_LinuxMouse_nGetButtonCount()
{
	return 3;
}

function Java_org_lwjgl_opengl_LinuxMouse_nQueryPointer()
{
}

function Java_org_lwjgl_opengl_LinuxMouse_nGetWindowHeight()
{
	return getCanvasHeight();
}

function Java_org_lwjgl_opengl_LinuxKeyboard_getModifierMapping()
{
}

function Java_org_lwjgl_opengl_LinuxKeyboard_nSetDetectableKeyRepeat()
{
}

function Java_org_lwjgl_opengl_LinuxKeyboard_openIM()
{
}

function Java_org_lwjgl_opengl_LinuxKeyboard_allocateComposeStatus()
{
}

function Java_org_lwjgl_opengl_LinuxContextImplementation_nCreate()
{
}

function Java_org_lwjgl_opengl_LinuxContextImplementation_nMakeCurrent()
{
}

function Java_org_lwjgl_opengl_LinuxContextImplementation_nIsCurrent()
{
	return true;
}

function Java_org_lwjgl_opengl_GLContext_ngetFunctionAddress(lib, stringPtr)
{
	// Return any non-zero address, methods are called by name anyway
	return 1;
}

function Java_org_lwjgl_opengl_GL11_nglGetString(lib, id, funcPtr)
{
	checkNoList(curList);
	// Special case GL_EXTENSION for now
	if(id == 0x1F03)
	{
		// TODO: Do we need any?
		return "";
	}
	else
	{
		return glCtx.getParameter(id);
	}
}

// LWJGL_INTEGER_PIXEL_STORE_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglGetIntegerv(lib, id, memPtr, funcPtr)
{
	checkNoList(curList);
	var v = lib.getJNIDataView();
	var buf = new Int32Array(v.buffer, Number(memPtr), 4);
	if(id == /*GL_VIEWPORT*/0xba2)
	{
		ensureFramebufferSize();
		buf[0] = 0;
		buf[1] = 0;
		buf[2] = fbWidth;
		buf[3] = fbHeight;
		return;
	}
	try
	{
		var value = glCtx.getParameter(id);
		if(typeof value === "number")
		{
			buf[0] = value | 0;
			return;
		}
		if(typeof value === "boolean")
		{
			buf[0] = value ? 1 : 0;
			return;
		}
		if(value != null && typeof value.length === "number")
		{
			var n = Math.min(4, value.length);
			for(var i=0;i<n;i++) buf[i] = Number(value[i]) | 0;
			return;
		}
	}
	catch(err)
	{
		warnOnce(attribStateWarnings, "get-integer-" + id,
			"LWJGL glGetIntegerv unsupported pname=" + id + " error=" + err);
		return;
	}
	if(verboseLog) console.log("glGetInteger", id);
}

function Java_org_lwjgl_opengl_GL11_nglPixelStorei(lib, pname, param, funcPtr)
{
	checkNoList(curList);
	try
	{
		glCtx.pixelStorei(pname, param);
	}
	catch(err)
	{
		warnOnce(attribStateWarnings, "pixel-store-" + pname,
			"LWJGL glPixelStorei unsupported pname=" + pname + " param=" + param + " error=" + err);
	}
}

function Java_org_lwjgl_opengl_GL11_nglGetError()
{
	checkNoList(curList);
	// We like living dangerously
	return 0;
}

function Java_org_lwjgl_opengl_LinuxContextImplementation_nSetSwapInterval()
{
}

function Java_org_lwjgl_opengl_GL11_nglClearColor(lib, r, g, b, a, funcPtr)
{
	checkNoList(curList);
	glCtx.clearColor(r, g, b, a);
	if(colorAttribShadow !== null)
	{
		if(Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) colorAttribShadow = null;
		else colorAttribShadow.clearColor = [r, g, b, a].map(Math.fround);
	}
}

function Java_org_lwjgl_opengl_GL11_nglClear(lib, a, funcPtr)
{
	checkNoList(curList);
	if(compatDrawDiagnosticsEnabled)
	{
		compatDrawDiagnostics.currentClears.push({
			mask: a,
			color: Array.from(glCtx.getParameter(glCtx.COLOR_CLEAR_VALUE)),
			colorMask: Array.from(glCtx.getParameter(glCtx.COLOR_WRITEMASK))
		});
		if(compatDrawDiagnostics.currentClears.length > 32) compatDrawDiagnostics.currentClears.shift();
	}
	glCtx.clear(a);
	return window.__STARSECTOR_RUNTIME_STATE__?.state === "campaign" &&
		window.__LWJGL_COMMAND_BATCH__ !== false && window.__LWJGL_VERTEX_BATCH__ === true;
}

// LWJGL_CAMPAIGN_BOUNDARY_EXPERIMENT_V1_BEGIN
// Diagnostic-only frame submission/pacing choices. Startup/title JNI calls stay
// synchronous. None is the existing path; no game draw or simulation is skipped.
var campaignBoundaryStats = { flushes: 0, rafRequests: 0, rafCompleted: 0, timerFallbacks: 0 };
if(typeof window !== "undefined") window.__lwjglCampaignBoundaryStats = campaignBoundaryStats;
function campaignFrameBoundary()
{
	if(typeof window === "undefined" || window.__STARSECTOR_RUNTIME_STATE__?.state !== "campaign") return;
	var mode = window.__LWJGL_CAMPAIGN_PACING__;
	if(mode === "flush")
	{
		glCtx.flush();
		campaignBoundaryStats.flushes++;
		return;
	}
	if(mode !== "raf" || typeof requestAnimationFrame !== "function" || document.visibilityState !== "visible") return;
	campaignBoundaryStats.rafRequests++;
	return new Promise(function(resolve) {
		var done = false;
		var frame = null;
		var timer = null;
		function complete(fromTimer) {
			if(done) return;
			done = true;
			if(fromTimer) { campaignBoundaryStats.timerFallbacks++; if(frame !== null) cancelAnimationFrame(frame); }
			else { campaignBoundaryStats.rafCompleted++; if(timer !== null) clearTimeout(timer); }
			resolve();
		}
		frame = requestAnimationFrame(function() { complete(false); });
		// Losing visibility during the pending frame must not strand the JVM.
		timer = setTimeout(function() { complete(true); }, 100);
	});
}
// LWJGL_CAMPAIGN_BOUNDARY_EXPERIMENT_V1_END

// LWJGL_UNCLIPPED_PRESENT_V1: a swap copies the complete rendered image.
// A game/UI scissor box must not clip that copy, but must still govern the next
// game draw. This temporary synchronous change does not mutate the shadow state.
function presentMainFramebuffer()
{
	var scissorEnabled = getCompatEnableState(glCtx.SCISSOR_TEST);
	try
	{
		if(scissorEnabled)
		{
			glCtx.disable(glCtx.SCISSOR_TEST);
			presentationStats.scissorProtectedPresents++;
		}
		glCtx.bindFramebuffer(glCtx.READ_FRAMEBUFFER, mainFb);
		glCtx.bindFramebuffer(glCtx.DRAW_FRAMEBUFFER, null);
		glCtx.blitFramebuffer(0, 0, fbWidth, fbHeight, 0, 0, fbWidth, fbHeight, glCtx.COLOR_BUFFER_BIT, glCtx.NEAREST);
	}
	finally
	{
		glCtx.bindFramebuffer(glCtx.READ_FRAMEBUFFER, mainFb);
		glCtx.bindFramebuffer(glCtx.DRAW_FRAMEBUFFER, mainFb);
		if(scissorEnabled) glCtx.enable(glCtx.SCISSOR_TEST);
	}
}

function Java_org_lwjgl_opengl_LinuxContextImplementation_nSwapBuffers()
{
	if(verboseLog)
		console.warn("SwapBuffer");
	ensureFramebufferSize();
	glCtx.bindFramebuffer(glCtx.READ_FRAMEBUFFER, mainFb);
	presentationStats.swapCount++;
	var swapNow = performance.now();
	recordPresentationFrameInterval(swapNow);
	observeDepthPacing(swapNow);
	if(presentationReadbackDiagnostics && presentationStats.samples.length < 8 && (presentationStats.swapCount == 1 || (presentationStats.swapCount % 300) == 0))
	{
		try
		{
			var sampleWidth = Math.max(1, Math.min(fbWidth, 256));
			var sampleHeight = Math.max(1, Math.min(fbHeight, 192));
			var sampleX = Math.max(0, Math.floor((fbWidth - sampleWidth) / 2));
			var sampleY = Math.max(0, Math.floor((fbHeight - sampleHeight) / 2));
			var sample = new Uint8Array(sampleWidth * sampleHeight * 4);
			glCtx.readPixels(sampleX, sampleY, sampleWidth, sampleHeight, glCtx.RGBA, glCtx.UNSIGNED_BYTE, sample);
			var nonBlack = 0;
			var sum = 0;
			for(var i=0;i<sample.length;i+=4)
			{
				var r = sample[i], g = sample[i + 1], b = sample[i + 2];
				if(r > 8 || g > 8 || b > 8) nonBlack++;
				sum += r + g + b;
			}
			presentationStats.lastFramebufferStatus = glCtx.checkFramebufferStatus(glCtx.READ_FRAMEBUFFER);
			presentationStats.lastViewport = Array.from(glCtx.getParameter(glCtx.VIEWPORT));
			presentationStats.samples.push({
				swap: presentationStats.swapCount,
				fbWidth,
				fbHeight,
				nonBlack,
				pixels: sampleWidth * sampleHeight,
				meanRgb: sum / Math.max(1, sampleWidth * sampleHeight * 3),
				framebufferStatus: presentationStats.lastFramebufferStatus,
				viewport: presentationStats.lastViewport
			});
		}
		catch(err)
		{
			presentationStats.samples.push({swap: presentationStats.swapCount, error: String(err)});
		}
	}
	presentMainFramebuffer();
	if(presenter) presenter.present();
	compatFinishFrame();
	frameCount++;
	if(frameLimit && frameCount >= frameLimit)
	{
		console.warn("Frame limit reached");
		return;
	}
	var campaignBoundary = campaignFrameBoundary();
	if(campaignBoundary) return campaignBoundary;
	// CheerpJ custom JNI calls must not keep the Java VM suspended on a browser
	// animation-frame Promise. The framebuffer has already been blitted above.
	return;
}

function Java_org_lwjgl_opengl_LinuxEvent_getPending()
{
	return eventQueue.length;
}

function Java_org_lwjgl_opengl_GL11_nglMatrixMode(lib, matrixMode, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglMatrixMode);
	if(matrixMode == 0x1700/*GL_MODELVIEW*/)
		curMatrixStack = modelViewMatrixStack;
	else if(matrixMode == 0x1701/*GL_PROJECTION*/)
		curMatrixStack = projMatrixStack;
	else if(matrixMode == 0x1702/*GL_TEXTURE*/)
		curMatrixStack = textureMatrixStack;
	else
		warnOnce(unsupportedMatrixModes, matrixMode, "Unsupported glMatrixMode value=" + matrixMode);
}

function Java_org_lwjgl_opengl_GL11_nglLoadIdentity(lib, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglLoadIdentity);
	glMatrix.mat4.identity(getCurMatrixTop());
	markCurMatrixUniformDirty();
}

function Java_org_lwjgl_opengl_GL11_nglOrtho(lib, left, right, bottom, top, nearVal, farVal, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglOrtho);
	var m = getCurMatrixTop();
	var o = glMatrix.mat4.create();
	glMatrix.mat4.ortho(o, left, right, bottom, top, nearVal, farVal);
	var out = glMatrix.mat4.create();
	setCurMatrixTop(glMatrix.mat4.multiply(out, m, o));
}

function Java_org_lwjgl_opengl_GL11_nglTranslatef(lib, x, y, z, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglTranslatef);
	var m = getCurMatrixTop();
	glMatrix.vec3.set(transformVector, x, y, z);
	setCurMatrixTop(glMatrix.mat4.translate(m, m, transformVector));
}

function Java_org_lwjgl_opengl_GL11_nglViewport(lib, x, y, width, height, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglViewport);
	glCtx.viewport(x, y, width, height);
	var value = extendedAttribShadow.viewport;
	if(value !== null && (x !== value.box[0] || y !== value.box[1] || width !== value.box[2] || height !== value.box[3])) extendedAttribShadow.viewport = null;
}

function Java_org_lwjgl_opengl_GL11_nglDisable(lib, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglDisable);
	if(a == glCtx.BLEND || a == glCtx.CULL_FACE || a == glCtx.DEPTH_TEST || a == glCtx.SCISSOR_TEST || a == glCtx.STENCIL_TEST)
	{
		if(extendedEnableShadow[a] === false) return;
		glCtx.disable(a);
		rememberExtendedEnableState(a, false);
	}
	else if(a == 0x0BC0/*GL_ALPHA_TEST*/)
	{
		alphaTestState.enabled = false;
		syncAlphaTestUniforms();
	}
	else if(a == glCtx.TEXTURE_2D || a == 0x806F/*GL_TEXTURE_3D*/)
	{
		setTexture2DEnabled(false);
	}
	else if(verboseLog)
		console.log("glDisable " + a.toString(16));
}

function Java_org_lwjgl_opengl_GL11_nglEnable(lib, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglEnable);
	if(a == glCtx.BLEND || a == glCtx.CULL_FACE || a == glCtx.DEPTH_TEST || a == glCtx.SCISSOR_TEST || a == glCtx.STENCIL_TEST)
	{
		if(extendedEnableShadow[a] === true) return;
		glCtx.enable(a);
		rememberExtendedEnableState(a, true);
	}
	else if(a == 0x0BC0/*GL_ALPHA_TEST*/)
	{
		alphaTestState.enabled = true;
		syncAlphaTestUniforms();
		warnOnce(alphaTestWarnings, "enabled", "LWJGL alpha-test compatibility enabled.");
	}
	else if(a == glCtx.TEXTURE_2D || a == 0x806F/*GL_TEXTURE_3D*/)
	{
		setTexture2DEnabled(true);
	}
	else if(verboseLog)
		console.log("glEnable " + a.toString(16));
}

function Java_org_lwjgl_opengl_GL11_nglGenTextures(lib, n, memPtr, funcPtr)
{
	checkNoList(curList);
	var v = lib.getJNIDataView();
	var buf = new Int32Array(v.buffer, Number(memPtr), n);
	for(var i=0;i<n;i++)
	{
		var id = textureObjects.length;
		buf[i] = id;
		textureObjects[id] = glCtx.createTexture();
		textureGenerateMipmap[id] = false;
		textureStorageUploadFormat[id] = null;
		textureStorageWidth[id] = 0;
		textureStorageHeight[id] = 0;
		if(compatDrawDiagnosticsEnabled)
			textureDebugInfo[id] = { id, fullUploadCount: 0, subUploadCount: 0, copyUploadCount: 0 };
	}
}

function Java_org_lwjgl_opengl_GL11_nglBindTexture(lib, target, id, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglBindTexture);
	assert(target == glCtx.TEXTURE_2D);
	boundTexture2DId = id;
	glCtx.bindTexture(target, textureObjects[id]);
}

// LWJGL_GENERATE_MIPMAP_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglTexParameteri(lib, target, pname, param, funcPtr)
{
	checkNoList(curList);
	if(pname == 0x8191/*GL_GENERATE_MIPMAP*/)
	{
		textureGenerateMipmap[boundTexture2DId] = !!param;
		return;
	}
	if((pname == glCtx.TEXTURE_WRAP_S || pname == glCtx.TEXTURE_WRAP_T) && param == 0x2900/*GL_CLAMP*/)
		param = glCtx.CLAMP_TO_EDGE;
	glCtx.texParameteri(target, pname, param);
}

function Java_org_lwjgl_opengl_GL11_nglTexImage2D(lib, target, level, internalFormat, width, height, border, format, type, memPtr, funcPtr)
{
	checkNoList(curList);
	assert(target == glCtx.TEXTURE_2D);
	var v = lib.getJNIDataView();
	var upload = normalizeTextureUpload(v, memPtr, width, height, internalFormat, format, type);
	glCtx.texImage2D(target, level, upload.internalFormat, width, height, border, upload.format, upload.type, upload.data);
	if(level == 0)
	{
		textureStorageUploadFormat[boundTexture2DId] = upload.format;
		textureStorageWidth[boundTexture2DId] = width;
		textureStorageHeight[boundTexture2DId] = height;
	}
	if(compatDrawDiagnosticsEnabled)
	{
		var info = textureDebugInfo[boundTexture2DId] || (textureDebugInfo[boundTexture2DId] = { id: boundTexture2DId, fullUploadCount: 0, subUploadCount: 0, copyUploadCount: 0 });
		info.fullUploadCount++;
		info.lastFullUpload = {
			level, requestedInternalFormat: internalFormat, requestedFormat: format,
			uploadInternalFormat: upload.internalFormat,
			...compatSummarizeTextureUpload(upload.data, width, height, upload.format, upload.type)
		};
	}
	if(level == 0 && textureGenerateMipmap[boundTexture2DId])
		glCtx.generateMipmap(target);
	if(strictWebGLValidation)
	{
		var texImageErr = glCtx.getError();
		if(texImageErr != glCtx.NO_ERROR)
		{
			warnOnce(
				texImageWarnings,
				"texImage-error-" + upload.internalFormat + "-" + upload.format + "-" + upload.type,
				"LWJGL texImage2D error=" + texImageErr + " ifmt=" + upload.internalFormat + " fmt=" + upload.format + " type=" + upload.type + " size=" + width + "x" + height + " ptr=" + memPtr + " dataCtor=" + (upload.data && upload.data.constructor ? upload.data.constructor.name : "null")
			);
		}
	}
}

function Java_org_lwjgl_opengl_GL11_nglTexCoordPointer(lib, size, type, stride, memPtr, funcPtr)
{
	texCoordData.size = size;
	texCoordData.type = type;
	texCoordData.stride = stride;
	texCoordData.pointer = Number(memPtr);
}

function Java_org_lwjgl_opengl_GL11_nglEnableClientState(lib, v, funcPtr)
{
	if(v == 0x8074/*GL_VERTEX_ARRAY*/)
	{
		vertexData.enabled = true;
	}
	else if(v == 0x8075/*GL_NORMAL_ARRAY*/)
	{
		normalData.enabled = true;
	}
	else if(v == 0x8076/*GL_COLOR_ARRAY*/)
	{
		colorData.enabled = true;
	}
	else if(v == 0x8078/*GL_TEXTURE_COORD_ARRAY*/)
	{
		texCoordData.enabled = true;
	}
	else if(verboseLog)
	{
		console.log("glEnableClientState");
	}
}

function Java_org_lwjgl_opengl_GL11_nglColorPointer(lib, size, type, stride, memPtr, funcPtr)
{
	colorData.size = size;
	colorData.type = type;
	colorData.stride = stride;
	colorData.pointer = Number(memPtr);
}

function Java_org_lwjgl_opengl_GL11_nglVertexPointer(lib, size, type, stride, memPtr, funcPtr)
{
	vertexData.size = size;
	vertexData.type = type;
	vertexData.stride = stride;
	vertexData.pointer = Number(memPtr);
}

function Java_org_lwjgl_opengl_GL11_nglDrawArrays(lib, mode, first, count, funcPtr)
{
	var v = lib.getJNIDataView();
	if(curList)
	{
		// Capture client state at this point in time
		return pushDrawArraysInList(curList, v, mode, first, count);
	}
	compatRecordClientDraw('client', v, vertexData, mode, count);
	// Upload vertex data
	uploadData(v, vertexData, vertexBuffer, vertexPosition, count);
	// Upload color data
	uploadData(v, colorData, colorBuffer, colorLocation, count);
	// Upload tex coord data
	uploadData(v, texCoordData, texCoordBuffer, texCoord, count);
	drawArraysImpl(mode, first, count);
}

function Java_org_lwjgl_opengl_GL11_nglDisableClientState(lib, v, funcPtr)
{
	if(v == 0x8074/*GL_VERTEX_ARRAY*/)
	{
		vertexData.enabled = false;
	}
	else if(v == 0x8075/*GL_NORMAL_ARRAY*/)
	{
		normalData.enabled = false;
	}
	else if(v == 0x8076/*GL_COLOR_ARRAY*/)
	{
		colorData.enabled = false;
	}
	else if(v == 0x8078/*GL_TEXTURE_COORD_ARRAY*/)
	{
		texCoordData.enabled = false;
	}
	else if(verboseLog)
	{
		console.log("glDisableClientState");
	}
}

function Java_org_lwjgl_opengl_GL11_nglColor4f(lib, r, g, b, a, funcPtr, batched = false)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglColor4f);
	immediateModeData.currentColor[0] = r;
	immediateModeData.currentColor[1] = g;
	immediateModeData.currentColor[2] = b;
	immediateModeData.currentColor[3] = a;
	if((immediateBeginActive || batched) && immediateInterleavedEnabled)
	{
		if(!presentationStats.immediateColorAttribDeferredObserved) presentationStats.immediateColorAttribDeferredObserved = true;
	}
	else applyCurrentColorAttrib();
}

// LWJGL_ALPHA_TEST_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglAlphaFunc(lib, func, ref, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglAlphaFunc);
	if(func < 0x0200/*GL_NEVER*/ || func > 0x0207/*GL_ALWAYS*/)
	{
		warnOnce(alphaTestWarnings, "invalid-func-" + func, "Unsupported LWJGL alpha-test func=" + func);
		return;
	}
	alphaTestState.func = func;
	alphaTestState.ref = Math.max(0, Math.min(1, ref));
	syncAlphaTestUniforms();
	warnOnce(alphaTestWarnings, "configured-" + func + "-" + alphaTestState.ref,
		"LWJGL alpha-test configured func=" + func + " ref=" + alphaTestState.ref);
}

function Java_org_lwjgl_opengl_GL11_nglGenLists(lib, range, funcPtr)
{
	checkNoList(curList);
	var ret = cmdLists.length;
	for(var i=0;i<range;i++)
		cmdLists.push([]);
	return ret;
}

function Java_org_lwjgl_opengl_GL11_nglListBase(lib, base, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglListBase);
	listBase = base;
}

function Java_org_lwjgl_opengl_GL11_nglNewList(lib, list, mode, funcPtr)
{
	checkNoList(curList);
	assert(mode == 0x1300/*GL_COMPILE*/);
	curList = cmdLists[list];
	// Wipe out the current contents of the list if any
	curList.length = 0;
}

function Java_org_lwjgl_opengl_GL11_nglEndList(lib, funcPtr)
{
	if(curList) packDisplayListVertices(curList);
	curList = null;
}

function Java_org_lwjgl_opengl_GL11_nglColor3f(lib, r, g, b, funcPtr, batched = false)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglColor3f);
	immediateModeData.currentColor[0] = r;
	immediateModeData.currentColor[1] = g;
	immediateModeData.currentColor[2] = b;
	immediateModeData.currentColor[3] = 1;
	if((immediateBeginActive || batched) && immediateInterleavedEnabled)
	{
		if(!presentationStats.immediateColorAttribDeferredObserved) presentationStats.immediateColorAttribDeferredObserved = true;
	}
	else applyCurrentColorAttrib();
	if(verboseLog)
		console.log("glColor3f");
}

function Java_org_lwjgl_opengl_LinuxDisplay_nGetNativeCursorCapabilities()
{
}

function Java_org_lwjgl_opengl_GL11_nglShadeModel()
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglShadeModel);
	if(verboseLog)
		console.log("glShaderModel");
}

function Java_org_lwjgl_opengl_GL11_nglClearDepth(lib, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglClearDepth);
	glCtx.clearDepth(a);
	rememberDepthStateWrite("clearValue", a);
	var value = extendedAttribShadow.depth;
	if(value !== null && (a !== value.clearValue)) extendedAttribShadow.depth = null;
}

function Java_org_lwjgl_opengl_GL11_nglDepthFunc(lib, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglDepthFunc);
	glCtx.depthFunc(a);
	rememberDepthStateWrite("func", a);
	var value = extendedAttribShadow.depth;
	if(value !== null && (a !== value.func)) extendedAttribShadow.depth = null;
}

function Java_org_lwjgl_opengl_GL11_nglCullFace(lib, mode, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglCullFace);
	glCtx.cullFace(mode);
}

// LWJGL_ATTRIB_STACK_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglIsEnabled(lib, cap, funcPtr)
{
	return getCompatEnableState(cap);
}
function Java_org_lwjgl_opengl_GL11_nglPushAttrib(lib, mask, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPushAttrib);
	attribStateStack.push(snapshotAttribState(mask));
}
function Java_org_lwjgl_opengl_GL11_nglPopAttrib(lib, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPopAttrib);
	if(attribStateStack.length == 0)
	{
		warnOnce(attribStateWarnings, 'underflow', 'LWJGL glPopAttrib ignored empty attribute stack.');
		return;
	}
	restoreAttribState(attribStateStack.pop());
}

function Java_org_lwjgl_opengl_GL11_nglPushMatrix(lib, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPushMatrix);
	var stack = ensureCurMatrixStack();
	var top = stack[stack.length - 1];
	stack.push(freeMatrices.length ? glMatrix.mat4.copy(freeMatrices.pop(), top) : glMatrix.mat4.clone(top));
}

function Java_org_lwjgl_opengl_GL11_nglPopMatrix(lib, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPopMatrix);
	var stack = ensureCurMatrixStack();
	if(stack.length <= 1)
	{
		warnOnce(
			matrixStackWarnings,
			"matrix-stack-underflow",
			"LWJGL ignored glPopMatrix at the base matrix to prevent stack underflow."
		);
		return;
	}
	var popped = stack.pop();
	if(popped && freeMatrices.length < 32) freeMatrices.push(popped);
	markCurMatrixUniformDirty();
}

function Java_org_lwjgl_opengl_GL11_nglMultMatrixf(lib, memPtr, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglMultMatrixf);
	var m = getCurMatrixTop();
	var v = lib.getJNIDataView();
	var buf = new Float32Array(v.buffer, Number(memPtr), 16);
	var out = glMatrix.mat4.create();
	setCurMatrixTop(glMatrix.mat4.multiply(out, m, buf));
}

function Java_org_lwjgl_opengl_GL11_nglRotatef(lib, angle, x, y, z, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglRotatef);
	var m = getCurMatrixTop();
	glMatrix.vec3.set(transformVector, x, y, z);
	setCurMatrixTop(glMatrix.mat4.rotate(m, m, angle * Math.PI / 180.0, transformVector));
}

function Java_org_lwjgl_opengl_GL11_nglDepthMask(lib, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglDepthMask);
	glCtx.depthMask(a);
	rememberDepthStateWrite("writeMask", a);
	var value = extendedAttribShadow.depth;
	if(value !== null && (!!a !== value.writeMask)) extendedAttribShadow.depth = null;
}

function Java_org_lwjgl_opengl_GL11_nglBlendFunc(lib, sfactor, dfactor)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglBlendFunc);
	// Compare both RGB and alpha since an attribute restore uses blendFuncSeparate.
	if(colorAttribShadow !== null &&
		colorAttribShadow.blendSrcRgb === sfactor && colorAttribShadow.blendDstRgb === dfactor &&
		colorAttribShadow.blendSrcAlpha === sfactor && colorAttribShadow.blendDstAlpha === dfactor) return;
	glCtx.blendFunc(sfactor, dfactor);
	if(colorAttribShadow !== null)
	{
		if(knownBlendFactor(sfactor) && knownBlendFactor(dfactor))
		{
			colorAttribShadow.blendSrcRgb = colorAttribShadow.blendSrcAlpha = sfactor;
			colorAttribShadow.blendDstRgb = colorAttribShadow.blendDstAlpha = dfactor;
		}
		else colorAttribShadow = null;
	}
}

function Java_org_lwjgl_opengl_GL11_nglColorMask(lib, r, g, b, a, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglColorMask);
	glCtx.colorMask(r, g, b, a);
	if(colorAttribShadow !== null) colorAttribShadow.colorMask = [!!r, !!g, !!b, !!a];
}

function Java_org_lwjgl_opengl_GL11_nglCopyTexImage2D(lib, target, level, internalFormat, x, y, width, height, border, funcPtr)
{
	checkNoList(curList);
	assert(target == glCtx.TEXTURE_2D);
	glCtx.copyTexImage2D(target, level, internalFormat, x, y, width, height, border);
	if(level == 0)
	{
		textureStorageUploadFormat[boundTexture2DId] = internalFormat;
		textureStorageWidth[boundTexture2DId] = width;
		textureStorageHeight[boundTexture2DId] = height;
	}
	if(compatDrawDiagnosticsEnabled)
	{
		var info = textureDebugInfo[boundTexture2DId] || (textureDebugInfo[boundTexture2DId] = { id: boundTexture2DId, fullUploadCount: 0, subUploadCount: 0, copyUploadCount: 0 });
		info.copyUploadCount++;
		info.lastCopyUpload = { kind: 'image', level, internalFormat, x, y, width, height };
	}
	if(level == 0 && textureGenerateMipmap[boundTexture2DId])
		glCtx.generateMipmap(target);
}

function Java_org_lwjgl_opengl_GL11_nglCopyTexSubImage2D(lib, target, level, xoffset, yoffset, x, y, width, height, funcPtr)
{
	checkNoList(curList);
	glCtx.copyTexSubImage2D(target, level, xoffset, yoffset, x, y, width, height);
	if(compatDrawDiagnosticsEnabled)
	{
		var info = textureDebugInfo[boundTexture2DId] || (textureDebugInfo[boundTexture2DId] = { id: boundTexture2DId, fullUploadCount: 0, subUploadCount: 0, copyUploadCount: 0 });
		info.copyUploadCount++;
		info.lastCopyUpload = { kind: 'sub-image', level, xoffset, yoffset, x, y, width, height };
	}
	if(level == 0 && textureGenerateMipmap[boundTexture2DId])
		glCtx.generateMipmap(target);
}

function Java_org_lwjgl_opengl_GL11_nglScalef(lib, x, y, z, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglScalef);
	var m = getCurMatrixTop();
	glMatrix.vec3.set(transformVector, x, y, z);
	setCurMatrixTop(glMatrix.mat4.scale(m, m, transformVector));
}

function Java_org_lwjgl_opengl_GL11_nglCallLists(lib, n, type, memPtr, funcPtr)
{
	checkNoList(curList);
	var v = lib.getJNIDataView();
	var buf;
	if(type == glCtx.UNSIGNED_BYTE)
		buf = new Uint8Array(v.buffer, Number(memPtr), n);
	else if(type == glCtx.UNSIGNED_SHORT)
		buf = new Uint16Array(v.buffer, Number(memPtr), n);
	else if(type == glCtx.UNSIGNED_INT)
		buf = new Uint32Array(v.buffer, Number(memPtr), n);
	else
	{
		warnOnce(unsupportedDrawModes, "calllists-" + type, "Unsupported glCallLists type=" + type);
		return;
	}
	for(var i=0;i<n;i++)
		callList(listBase + buf[i]);
}

function Java_org_lwjgl_opengl_GL11_nglFlush()
{
	checkNoList(curList);
	glCtx.flush();
}

function Java_org_lwjgl_opengl_GL11_nglTexSubImage2D(lib, target, level, xoffset, yoffset, width, height, format, type, memPtr, funcPtr)
{
	checkNoList(curList);
	assert(target == glCtx.TEXTURE_2D);
	var v = lib.getJNIDataView();
	var trackedStorageFormat = textureStorageUploadFormat[boundTexture2DId];
	var trackedWidth = textureStorageWidth[boundTexture2DId] || 0;
	var trackedHeight = textureStorageHeight[boundTexture2DId] || 0;
	// Starsector's loader normally requests RGBA storage even for RGB source
	// pixels. A deferred handle has no base glTexImage2D call from which to retain
	// that internal format, so preserve the same WebGL-compatible RGBA contract.
	var storageFormat = trackedStorageFormat || (format == glCtx.RGB ? glCtx.RGBA : format);
	var upload = normalizeTextureUpload(v, memPtr, width, height, storageFormat, format, type);
	// LWJGL_TEX_SUBIMAGE_STORAGE_COMPAT_V1: the browser's deferred loader may
	// retain a desktop texture handle before its WebGL storage has been created,
	// or its tiny placeholder can be smaller than the eventual decoded image. A
	// zero-offset level-zero refresh carries every pixel needed to establish or
	// grow that storage; partial updates retain strict texSubImage2D semantics.
	var regionExceedsStorage = xoffset + width > trackedWidth || yoffset + height > trackedHeight;
	var promotedToFullImage = level == 0 && xoffset == 0 && yoffset == 0 && (!trackedStorageFormat || regionExceedsStorage);
	if(promotedToFullImage)
	{
		glCtx.texImage2D(target, level, upload.format, width, height, 0, upload.format, upload.type, upload.data);
		textureStorageUploadFormat[boundTexture2DId] = upload.format;
		textureStorageWidth[boundTexture2DId] = width;
		textureStorageHeight[boundTexture2DId] = height;
	}
	else
	{
		glCtx.texSubImage2D(target, level, xoffset, yoffset, width, height, upload.format, upload.type, upload.data);
	}
	if(compatDrawDiagnosticsEnabled)
	{
		var info = textureDebugInfo[boundTexture2DId] || (textureDebugInfo[boundTexture2DId] = { id: boundTexture2DId, fullUploadCount: 0, subUploadCount: 0, copyUploadCount: 0 });
		info.subUploadCount++;
		info.lastSubUpload = {
			level, xoffset, yoffset, requestedFormat: format, promotedToFullImage,
			trackedWidth, trackedHeight, regionExceedsStorage,
			...compatSummarizeTextureUpload(upload.data, width, height, upload.format, upload.type)
		};
	}
	if(level == 0 && textureGenerateMipmap[boundTexture2DId])
		glCtx.generateMipmap(target);
	if(strictWebGLValidation)
	{
		var texSubImageErr = glCtx.getError();
		if(texSubImageErr != glCtx.NO_ERROR)
		{
			warnOnce(
				texImageWarnings,
				"texSubImage-error-" + upload.format + "-" + upload.type,
				"LWJGL texSubImage2D error=" + texSubImageErr + " fmt=" + upload.format + " type=" + upload.type + " size=" + width + "x" + height + " ptr=" + memPtr + " dataCtor=" + (upload.data && upload.data.constructor ? upload.data.constructor.name : "null")
			);
		}
	}
}

function Java_org_lwjgl_opengl_GL11_nglGetFloatv(lib, a, memPtr, funcPtr)
{
	checkNoList(curList);
	var v = lib.getJNIDataView();
	var buf = new Float32Array(v.buffer, Number(memPtr), 16);
	if(a == /*GL_MODELVIEW_MATRIX*/0xba6)
	{
		var m = modelViewMatrixStack[modelViewMatrixStack.length - 1];
		for(var i=0;i<16;i++)
			buf[i] = m[i];
	}
	else if(a == /*GL_PROJECTION_MATRIX*/0xba7)
	{
		var m = projMatrixStack[projMatrixStack.length - 1];
		for(var i=0;i<16;i++)
			buf[i] = m[i];
	}
	else if(verboseLog)
	{
		console.log("glGetFloat "+a);
	}
}

function Java_org_lwjgl_opengl_GL11_nglFogfv()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glFog");
}

function Java_org_lwjgl_opengl_GL11_nglNormal3f()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glNormal3f");
}

function Java_org_lwjgl_opengl_GL11_nglFogi()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glFogi");
}

function Java_org_lwjgl_opengl_GL11_nglFogf()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glFogf");
}

function Java_org_lwjgl_opengl_GL11_nglColorMaterial()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glColorMaterial");
}

function Java_org_lwjgl_opengl_GL11_nglCallList(lib, listId, funcPtr)
{
	checkNoList(curList);
	callList(listId);
}

function Java_org_lwjgl_opengl_GL13_nglActiveTexture()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glActiveTexture");
}

function Java_org_lwjgl_opengl_GL11_nglLightfv()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glLightfv");
}

function Java_org_lwjgl_opengl_GL11_nglLightModelfv()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glLightModelfv");
}

function Java_org_lwjgl_opengl_GL11_nglNormalPointer(lib, type, stride, memPtr, funcPtr)
{
	normalData.size = 3;
	normalData.type = type;
	normalData.stride = stride;
	normalData.pointer = Number(memPtr);
}

function Java_org_lwjgl_opengl_GL13_nglMultiTexCoord2f()
{
	checkNoList(curList);
	if(verboseLog)
		console.log("glMultiTexCoord2f");
}

function Java_org_lwjgl_opengl_GL13_nglClientActiveTexture()
{
	if(verboseLog)
		console.log("glClientActiveTexture");
}

// LWJGL_RASTER_STATE_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglScissor(lib, x, y, width, height, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglScissor);
	glCtx.scissor(x, y, Math.max(0, width), Math.max(0, height));
}
function Java_org_lwjgl_opengl_GL11_nglStencilFunc(lib, func, ref, mask, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglStencilFunc);
	glCtx.stencilFunc(func, ref, mask >>> 0);
	var value = extendedAttribShadow.stencil;
	if(value !== null && (func !== value.func || ref !== value.ref || (mask >>> 0) !== value.valueMask)) extendedAttribShadow.stencil = null;
}
function Java_org_lwjgl_opengl_GL11_nglStencilOp(lib, sfail, dpfail, dppass, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglStencilOp);
	glCtx.stencilOp(sfail, dpfail, dppass);
	var value = extendedAttribShadow.stencil;
	if(value !== null && (sfail !== value.fail || dpfail !== value.depthFail || dppass !== value.depthPass)) extendedAttribShadow.stencil = null;
}

// LWJGL_POINT_SIZE_COMPAT_V1
function Java_org_lwjgl_opengl_GL11_nglPointSize(lib, size, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPointSize);
	pointSizeState = Math.max(1, Number(size) || 1);
	glCtx.uniform1f(pointSizeLocation, pointSizeState);
}

function Java_org_lwjgl_opengl_GL11_nglLineWidth(lib, width, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglLineWidth);
	try { glCtx.lineWidth(width); } catch(_) {}
}

function Java_org_lwjgl_opengl_GL11_nglPolygonOffset(lib, factor, units, funcPtr)
{
	if(curList) return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglPolygonOffset);
	glCtx.polygonOffset(factor, units);
}

function Java_org_lwjgl_opengl_GL11_nglBegin(lib, mode, funcPtr)
{
	if(curList)
	{
		pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglBegin);
		return false;
	}
	immediateModeData.mode = mode;
	immediateModeData.vertexPos = 0;
	immediateModeData.colorPos = 0;
	immediateModeData.texCoordPos = 0;
	immediateModeData.interleavedPos = 0;
	immediateBeginActive = true;
	// Preserve the existing bridge begin-local texcoord semantics: a vertex
	// without an explicit texcoord in a new begin/end block starts at (0, 0).
	immediateModeData.currentTexCoord[0] = 0;
	immediateModeData.currentTexCoord[1] = 0;
	var batchRequested = typeof window !== "undefined" && window.__LWJGL_VERTEX_BATCH__ === true;
	if(typeof vertexBatchStats !== "undefined")
	{
		vertexBatchCurrentVertices = 0;
		if(batchRequested) vertexBatchStats.enabledBegins++;
		else vertexBatchStats.disabledBegins++;
	}
	return batchRequested;
}

function Java_org_lwjgl_opengl_GL11_nglTexCoord2f(lib, x, y, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglTexCoord2f);
	immediateModeData.currentTexCoord[0] = x;
	immediateModeData.currentTexCoord[1] = y;
	if(immediateInterleavedEnabled) return;
	var curPos = immediateModeData.texCoordPos;
	immediateModeData.texCoordBuf =
		ensureImmediateArrayCapacity(immediateModeData.texCoordBuf, curPos + 2);
	immediateModeData.texCoordBuf[curPos] = x;
	immediateModeData.texCoordBuf[curPos + 1] = y;
	immediateModeData.texCoordPos = curPos + 2;
}

// LWJGL_COMMAND_BATCH_BEGIN
// Same operations as the scalar bridge, including list replay, state changes,
// and each original Begin/End. Only the synchronous JNI transport differs.
var commandBatchStats = { calls: 0, commands: 0, vertices: 0 };
if(typeof window !== "undefined") window.__lwjglCommandBatchStats = commandBatchStats;
// Widths include the opcode. Never consume the unused tail of the staging array.
var commandWidths = [0, 6, 2, 1, 5, 4, 2, 2, 3, 3, 1, 1, 4, 5, 4, 2, 3, 2, 2];
function Java_org_lwjgl_opengl_GL11_nglSubmitCommands(lib, data, count)
{
	if(curList || !(data instanceof Float64Array) || !Number.isInteger(count) ||
		count <= 0 || count > 8192 || count > data.length)
		throw new Error("Invalid LWJGL command batch");
	var vertices = 0, commands = 0, width;
	for(var i = 0; i < count; i += width)
	{
		var op = data[i];
		width = commandWidths[op];
		if(!width || i + width > count) throw new Error("Invalid LWJGL command at " + i);
		switch(op)
		{
		case 1:
			appendImmediateVertex(data[i + 1], data[i + 2], data[i + 3], data[i + 4], data[i + 5]);
			vertexBatchCurrentVertices++;
			vertices++;
			break;
		case 2: Java_org_lwjgl_opengl_GL11_nglBegin(lib, data[i + 1], 0); break;
		case 3: Java_org_lwjgl_opengl_GL11_nglEnd(lib, 0); break;
		case 4: Java_org_lwjgl_opengl_GL11_nglColor4f(lib, data[i + 1], data[i + 2], data[i + 3], data[i + 4], 0, true); break;
		case 5: Java_org_lwjgl_opengl_GL11_nglColor3f(lib, data[i + 1], data[i + 2], data[i + 3], 0, true); break;
		case 6: Java_org_lwjgl_opengl_GL11_nglEnable(lib, data[i + 1], 0); break;
		case 7: Java_org_lwjgl_opengl_GL11_nglDisable(lib, data[i + 1], 0); break;
		case 8: Java_org_lwjgl_opengl_GL11_nglBindTexture(lib, data[i + 1], data[i + 2], 0); break;
		case 9: Java_org_lwjgl_opengl_GL11_nglBlendFunc(lib, data[i + 1], data[i + 2], 0); break;
		case 10: Java_org_lwjgl_opengl_GL11_nglPushMatrix(lib, 0); break;
		case 11: Java_org_lwjgl_opengl_GL11_nglPopMatrix(lib, 0); break;
		case 12: Java_org_lwjgl_opengl_GL11_nglTranslatef(lib, data[i + 1], data[i + 2], data[i + 3], 0); break;
		case 13: Java_org_lwjgl_opengl_GL11_nglRotatef(lib, data[i + 1], data[i + 2], data[i + 3], data[i + 4], 0); break;
		case 14: Java_org_lwjgl_opengl_GL11_nglScalef(lib, data[i + 1], data[i + 2], data[i + 3], 0); break;
		case 15: Java_org_lwjgl_opengl_GL11_nglCallList(lib, data[i + 1], 0); break;
		case 16: Java_org_lwjgl_opengl_GL11_nglAlphaFunc(lib, data[i + 1], data[i + 2], 0); break;
		case 17:
			var mask = data[i + 1];
			Java_org_lwjgl_opengl_GL11_nglColorMask(lib, !!(mask & 1), !!(mask & 2), !!(mask & 4), !!(mask & 8), 0);
			break;
		case 18: Java_org_lwjgl_opengl_GL11_nglLineWidth(lib, data[i + 1], 0); break;
		}
		commands++;
	}
	if(vertices) vertexBatchStats.batchCalls++;
	commandBatchStats.calls++;
	commandBatchStats.commands += commands;
	commandBatchStats.vertices += vertices;
}
// LWJGL_COMMAND_BATCH_END

// LWJGL_VERTEX_BATCH_V1_BEGIN
// One bounded direct-memory geometry message replaces many JNI vertex calls.
// State/color changes are still sent in order by GL11.java. The counters for
// submitted geometry are published together at glEnd, outside the vertex loop.
var vertexBatchStats = {
    enabledBegins: 0, disabledBegins: 0, batchCalls: 0, singleCalls: 0, pairCalls: 0, quadCalls: 0, batchVertices: 0,
    legacyVertices: 0, drawVertices: 0, draws: 0, memoryViewCreations: 0
};
var vertexBatchCurrentVertices = 0;
// Cache the whole JNI heap view, not the per-message range. The Java buffer
// address is reused, but CheerpJ may replace or resize its underlying memory.
var vertexBatchMemoryView = null;
var vertexBatchMemoryByteLength = -1;
if(typeof window !== "undefined") window.__lwjglVertexBatchStats = vertexBatchStats;
function Java_org_lwjgl_opengl_GL11_nglAppendVertexBatch(lib, address, count, funcPtr)
{
    if(curList || !immediateBeginActive)
        throw new Error("LWJGL vertex batch outside an immediate primitive");
    var offset = Number(address);
    if(!Number.isSafeInteger(offset) || offset <= 0 || (offset % 4) !== 0 ||
        !Number.isInteger(count) || count < 1 || count > 1024)
        throw new Error("LWJGL invalid vertex batch range");
    var view = lib.getJNIDataView();
    var memory = view.buffer;
    var byteLength = memory.byteLength;
    var bytes = count * 5 * 4;
    if(offset > byteLength - bytes)
        throw new Error("LWJGL vertex batch exceeds JNI memory");
    if(!vertexBatchMemoryView || vertexBatchMemoryView.buffer !== memory ||
        vertexBatchMemoryByteLength !== byteLength)
    {
        vertexBatchMemoryView = new Float32Array(memory, 0, Math.floor(byteLength / 4));
        vertexBatchMemoryByteLength = byteLength;
        vertexBatchStats.memoryViewCreations++;
    }
    var data = vertexBatchMemoryView;
    var end = offset / 4 + count * 5;
    if(immediateInterleavedEnabled)
    {
        // A batch carries one current color. Grow and commit the destination
        // once for the whole message, preserving the scalar Float32 layout.
        var pos = immediateModeData.interleavedPos;
        var out = ensureImmediateArrayCapacity(immediateModeData.interleavedBuf, pos + count * 9);
        var color = immediateModeData.currentColor;
        for(var i = offset / 4; i < end; i += 5)
        {
            out[pos++] = data[i];
            out[pos++] = data[i + 1];
            out[pos++] = data[i + 2];
            out[pos++] = color[0];
            out[pos++] = color[1];
            out[pos++] = color[2];
            out[pos++] = color[3];
            out[pos++] = data[i + 3];
            out[pos++] = data[i + 4];
        }
        immediateModeData.interleavedBuf = out;
        immediateModeData.interleavedPos = pos;
        immediateModeData.currentTexCoord[0] = data[end - 2];
        immediateModeData.currentTexCoord[1] = data[end - 1];
    }
    else
    {
        for(var j = offset / 4; j < end; j += 5)
            appendImmediateVertex(data[j], data[j+1], data[j+2], data[j+3], data[j+4]);
    }
    vertexBatchCurrentVertices += count;
    vertexBatchStats.batchCalls++;
}
// LWJGL_VERTEX_SINGLE_TRANSPORT_V1: one explicit float vertex with the same
// state guard and completed-batch accounting as the other fixed-size messages.
function Java_org_lwjgl_opengl_GL11_nglAppendVertexSingle(lib,
    x0, y0, z0, s0, t0, funcPtr)
{
    if(curList || !immediateBeginActive)
        throw new Error("LWJGL vertex batch outside an immediate primitive");
    appendImmediateVertex(x0, y0, z0, s0, t0);
    vertexBatchCurrentVertices++;
    vertexBatchStats.batchCalls++;
    vertexBatchStats.singleCalls++;
}
// LWJGL_VERTEX_PAIR_TRANSPORT_V1: two explicit float vertices, preserving
// the original primitive and renderer color without a JNI-memory copy/read.
function Java_org_lwjgl_opengl_GL11_nglAppendVertexPair(lib,
    x0, y0, z0, s0, t0, x1, y1, z1, s1, t1, funcPtr)
{
    if(curList || !immediateBeginActive)
        throw new Error("LWJGL vertex batch outside an immediate primitive");
    appendImmediateVertex(x0, y0, z0, s0, t0);
    appendImmediateVertex(x1, y1, z1, s1, t1);
    vertexBatchCurrentVertices += 2;
    vertexBatchStats.batchCalls++;
    vertexBatchStats.pairCalls++;
}
// LWJGL_VERTEX_QUAD_TRANSPORT_V1: four explicit float vertices, same append
// semantics and current color as the generic receiver, with no heap view/copy.
function Java_org_lwjgl_opengl_GL11_nglAppendVertexQuad(lib,
    x0, y0, z0, s0, t0, x1, y1, z1, s1, t1,
    x2, y2, z2, s2, t2, x3, y3, z3, s3, t3, funcPtr)
{
    if(curList || !immediateBeginActive)
        throw new Error("LWJGL vertex batch outside an immediate primitive");
    appendImmediateVertex(x0, y0, z0, s0, t0);
    appendImmediateVertex(x1, y1, z1, s1, t1);
    appendImmediateVertex(x2, y2, z2, s2, t2);
    appendImmediateVertex(x3, y3, z3, s3, t3);
    vertexBatchCurrentVertices += 4;
    vertexBatchStats.batchCalls++;
    vertexBatchStats.quadCalls++;
}
// LWJGL_VERTEX_BATCH_V1_END

// LWJGL_IMMEDIATE_VERTEX_BATCH_V1
function appendImmediateVertex(x, y, z, texS, texT)
{
	if(immediateInterleavedEnabled)
	{
		var pos = immediateModeData.interleavedPos;
		var out = immediateModeData.interleavedBuf;
		if(pos + 9 > out.length)
			immediateModeData.interleavedBuf = out = ensureImmediateArrayCapacity(out, pos + 9);
		var color = immediateModeData.currentColor;
		out[pos] = x; out[pos + 1] = y; out[pos + 2] = z;
		out[pos + 3] = color[0]; out[pos + 4] = color[1];
		out[pos + 5] = color[2]; out[pos + 6] = color[3];
		out[pos + 7] = texS; out[pos + 8] = texT;
		immediateModeData.interleavedPos = pos + 9;
		immediateModeData.currentTexCoord[0] = texS;
		immediateModeData.currentTexCoord[1] = texT;
		return;
	}
	var curPos = immediateModeData.vertexPos;
	immediateModeData.vertexBuf = ensureImmediateArrayCapacity(immediateModeData.vertexBuf, curPos + 3);
	immediateModeData.vertexBuf[curPos] = x;
	immediateModeData.vertexBuf[curPos + 1] = y;
	immediateModeData.vertexBuf[curPos + 2] = z;
	immediateModeData.vertexPos = curPos + 3;
	var texPos = immediateModeData.texCoordPos;
	immediateModeData.texCoordBuf = ensureImmediateArrayCapacity(immediateModeData.texCoordBuf, texPos + 2);
	immediateModeData.texCoordBuf[texPos] = texS;
	immediateModeData.texCoordBuf[texPos + 1] = texT;
	immediateModeData.texCoordPos = texPos + 2;
	var colorPos = immediateModeData.colorPos;
	immediateModeData.colorBuf = ensureImmediateArrayCapacity(immediateModeData.colorBuf, colorPos + 4);
	immediateModeData.colorBuf[colorPos] = immediateModeData.currentColor[0];
	immediateModeData.colorBuf[colorPos + 1] = immediateModeData.currentColor[1];
	immediateModeData.colorBuf[colorPos + 2] = immediateModeData.currentColor[2];
	immediateModeData.colorBuf[colorPos + 3] = immediateModeData.currentColor[3];
	immediateModeData.colorPos = colorPos + 4;
}
function Java_org_lwjgl_opengl_GL11_nglVertex3fTexCoord(lib, x, y, z, texS, texT, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglVertex3fTexCoord);
	appendImmediateVertex(x, y, z, texS, texT);
}

function Java_org_lwjgl_opengl_GL11_nglVertex3f(lib, x, y, z, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglVertex3f);
	var texPos = immediateModeData.texCoordPos;
	var texS = immediateInterleavedEnabled ? immediateModeData.currentTexCoord[0] : (texPos >= 2 ? immediateModeData.texCoordBuf[texPos - 2] : 0);
	var texT = immediateInterleavedEnabled ? immediateModeData.currentTexCoord[1] : (texPos >= 2 ? immediateModeData.texCoordBuf[texPos - 1] : 0);
	appendImmediateVertex(x, y, z, texS, texT);
}

function uploadImmediateInterleaved(vertexCount)
{
	var floatCount = vertexCount * 9;
	var data = immediateModeData.interleavedBuf;
	var stride = 9 * 4;
	glCtx.bindBuffer(glCtx.ARRAY_BUFFER, vertexBuffer);
	// Immediate data is consumed once, then replaced. Use the WebGL2 range
	// overload to avoid allocating a subarray per draw. A zero length means
	// "to the end" in that overload, so explicitly allocate an empty store.
	if(floatCount === 0) glCtx.bufferData(glCtx.ARRAY_BUFFER, 0, glCtx.STREAM_DRAW);
	else glCtx.bufferData(glCtx.ARRAY_BUFFER, data, glCtx.STREAM_DRAW, 0, floatCount);
	if(immediatePointerLayoutDirty)
	{
		glCtx.vertexAttribPointer(vertexPosition, 3, glCtx.FLOAT, false, stride, 0);
		glCtx.vertexAttribPointer(colorLocation, 4, glCtx.FLOAT, false, stride, 3 * 4);
		glCtx.vertexAttribPointer(texCoord, 2, glCtx.FLOAT, false, stride, 7 * 4);
		immediatePointerLayoutDirty = false;
		presentationStats.immediatePointerLayoutRefreshes++;
	}
	setBridgeVertexArrayEnabled(vertexPosition, true);
	setBridgeVertexArrayEnabled(colorLocation, true);
	setBridgeVertexArrayEnabled(texCoord, true);
	if(strictWebGLValidation)
	{
		var attribErr = glCtx.getError();
		if(attribErr != glCtx.NO_ERROR)
			warnOnce(clientArrayWarnings, "immediate-interleaved-attrib-error-" + attribErr,
				"LWJGL interleaved immediate vertexAttribPointer error=" + attribErr);
	}
	if(detailedDrawTelemetryEnabled)
	{
		presentationStats.immediateInterleavedDraws++;
		presentationStats.immediateInterleavedUploads++;
		presentationStats.immediateInterleavedUploadsSaved += 2;
		presentationStats.immediateInterleavedBytes += floatCount * 4;
	}
}
function Java_org_lwjgl_opengl_GL11_nglEnd(lib, funcPtr)
{
	if(curList)
		return pushInList(curList, arguments, Java_org_lwjgl_opengl_GL11_nglEnd);
	immediateBeginActive = false;
	var vertexCount = immediateInterleavedEnabled ? immediateModeData.interleavedPos / 9 : immediateModeData.vertexPos / 3;
	compatRecordImmediateDraw(immediateModeData.mode, vertexCount);
	if(immediateInterleavedEnabled)
	{
		uploadImmediateInterleaved(vertexCount);
	}
	else
	{
		// Exact legacy fallback: three independent position/color/texcoord uploads.
		uploadDataImpl(immediateModeData.vertexBuf.subarray(0, immediateModeData.vertexPos), vertexBuffer, vertexPosition, 3, glCtx.FLOAT, 3 * 4);
		uploadDataImpl(immediateModeData.colorBuf.subarray(0, vertexCount * 4), colorBuffer, colorLocation, 4, glCtx.FLOAT, 4 * 4);
		if(immediateModeData.texCoordPos >= vertexCount * 2)
			uploadDataImpl(immediateModeData.texCoordBuf.subarray(0, vertexCount * 2), texCoordBuffer, texCoord, 2, glCtx.FLOAT, 2 * 4);
		else
		{
			setBridgeVertexArrayEnabled(texCoord, false);
			glCtx.vertexAttrib2f(texCoord, 0, 0);
		}
	}
	// NOTE: We count vertices
	drawArraysImpl(immediateModeData.mode, 0, vertexCount);
	if(typeof vertexBatchStats !== "undefined")
	{
		vertexBatchStats.batchVertices += vertexBatchCurrentVertices;
		vertexBatchStats.legacyVertices += vertexCount - vertexBatchCurrentVertices;
		vertexBatchStats.drawVertices += vertexCount;
		vertexBatchStats.draws++;
		vertexBatchCurrentVertices = 0;
	}
}

// These stubs make sure audio creation fails sooner rather than later
function Java_org_lwjgl_openal_AL_nCreate()
{
}

function Java_org_lwjgl_openal_AL10_initNativeStubs()
{
}

function Java_org_lwjgl_openal_ALC10_initNativeStubs()
{
}

function Java_org_lwjgl_openal_ALC10_nalcOpenDevice()
{
}

function Java_org_lwjgl_openal_AL_resetNativeStubs()
{
}

function Java_org_lwjgl_openal_AL_nDestroy()
{
}

// Basic input support
async function Java_org_lwjgl_opengl_LinuxEvent_createEventBuffer(lib)
{
	// This is intended to represent a X11 event, but we are free to use any layout
	var ByteBuffer = await lib.java.nio.ByteBuffer;
	return await ByteBuffer.allocateDirect(4 * 8);
}

async function Java_org_lwjgl_opengl_LinuxEvent_nNextEvent(lib, windowId, buffer)
{
	var bufferAddr = Number(await buffer.address());
	var v = lib.getJNIDataView();
	var e = eventQueue.shift();
	if(!e) return;
	inputStats.deliveredEvents++;
	const writeI32 = (off, value) => v.setInt32(bufferAddr + off, Number(value || 0), true);
	writeI32(16, Math.floor(e.time || performance.now()));
	switch(e.type)
	{
		case "focus": writeI32(0, 9/*FocusIn*/); break;
		case "blur": writeI32(0, 10/*FocusOut*/); break;
		case "mousedown":
			writeI32(0, 4/*ButtonPress*/); writeI32(4, e.x); writeI32(8, e.y); writeI32(12, e.button); break;
		case "mouseup":
			writeI32(0, 5/*ButtonRelease*/); writeI32(4, e.x); writeI32(8, e.y); writeI32(12, e.button); break;
		case "mousemove":
			writeI32(0, 6/*MotionNotify*/); writeI32(4, e.x); writeI32(8, e.y); break;
		case "keydown":
			writeI32(0, 2/*KeyPress*/); writeI32(4, e.keySym); writeI32(8, e.keyCode); writeI32(12, e.keyState); writeI32(20, e.charCode); break;
		case "keyup":
			writeI32(0, 3/*KeyRelease*/); writeI32(4, e.keySym); writeI32(8, e.keyCode); writeI32(12, e.keyState); writeI32(20, e.charCode); break;
		default:
			warnOnce(unsupportedEventTypes, e.type, "Unsupported X11 event type=" + e.type);
	}
}

async function linuxEventBufferView(lib, buffer)
{
	const bufferAddr = Number(await buffer.address());
	return {addr: bufferAddr, view: lib.getJNIDataView()};
}
function Java_org_lwjgl_opengl_LinuxEvent_nGetWindow() { return 0; }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetType(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+0,true); }
function Java_org_lwjgl_opengl_LinuxEvent_nFilterEvent() { return false; }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonTime(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+16,true); }
function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonRoot() { return 0; }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonXRoot(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+4,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonYRoot(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+8,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonX(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+4,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonY(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+8,true); }
function Java_org_lwjgl_opengl_LinuxEvent_nGetFocusDetail() { return 0; }
function Java_org_lwjgl_opengl_LinuxEvent_nGetFocusMode() { return 0; }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonType(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+0,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonButton(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+12,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetButtonState(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+12,true); }

function Java_org_lwjgl_opengl_LinuxDisplay_nGrabPointer()
{
	if(!lockedMousePos) lockedMousePos = { x: getCanvasWidth()/2, y: getCanvasHeight()/2 };
	requestGamePointerLock();
}
function Java_org_lwjgl_opengl_LinuxDisplay_nUngrabPointer()
{
	try { if(document.pointerLockElement === glCanvas) document.exitPointerLock(); } catch(_) {}
	lockedMousePos = null;
}
function Java_org_lwjgl_opengl_LinuxDisplay_nDefineCursor() {}
function Java_org_lwjgl_opengl_LinuxDisplay_getRootWindow() { return 0; }
function Java_org_lwjgl_opengl_LinuxDisplay_nSetWindowIcon() {}
function Java_org_lwjgl_opengl_LinuxMouse_nGetWindowWidth() { return getCanvasWidth(); }
function Java_org_lwjgl_opengl_LinuxMouse_nSendWarpEvent() {}
function Java_org_lwjgl_opengl_LinuxMouse_nWarpCursor(lib, display, window, x, y) { lockedMousePos = {x:Number(x)||0, y:Number(y)||0}; }
function Java_org_lwjgl_opengl_LinuxEvent_nSetWindow() {}
function Java_org_lwjgl_opengl_LinuxEvent_nSendEvent() {}
async function Java_org_lwjgl_opengl_LinuxEvent_nGetKeyAddress(lib, buffer) { return Number(await buffer.address()); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetKeyTime(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+16,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetKeyType(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+0,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetKeyKeyCode(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+8,true); }
async function Java_org_lwjgl_opengl_LinuxEvent_nGetKeyState(lib, buffer) { const b=await linuxEventBufferView(lib,buffer); return b.view.getInt32(b.addr+12,true); }
function Java_org_lwjgl_opengl_LinuxKeyboard_lookupKeysym(lib, eventPtr, index)
{
	const v = lib.getJNIDataView();
	return v.getInt32(Number(eventPtr) + 4, true);
}
async function Java_org_lwjgl_opengl_LinuxKeyboard_lookupString(lib, eventPtr, buffer)
{
	const dstAddr = Number(await buffer.address());
	const v = lib.getJNIDataView();
	const charCode = v.getInt32(Number(eventPtr) + 20, true);
	if(!charCode) return 0;
	v.setInt8(dstAddr, charCode & 0xff);
	return 1;
}

export default {
	Java_org_lwjgl_input_Keyboard_nReset,
	Java_org_lwjgl_input_Keyboard_nPoll,
	Java_org_lwjgl_input_Keyboard_nIsKeyDown,
	Java_org_lwjgl_input_Keyboard_nNext,
	Java_org_lwjgl_input_Keyboard_nGetEventKey,
	Java_org_lwjgl_input_Keyboard_nGetEventKeyState,
	Java_org_lwjgl_input_Keyboard_nGetEventCharacter,
	Java_org_lwjgl_input_Keyboard_nGetEventNanoseconds,
	Java_org_lwjgl_input_Keyboard_nIsRepeatEvent,
	Java_org_lwjgl_input_Keyboard_nSetRepeatEvents,
	Java_org_lwjgl_input_Mouse_nReset,
	Java_org_lwjgl_input_Mouse_nPoll,
	Java_org_lwjgl_input_Mouse_nIsButtonDown,
	Java_org_lwjgl_input_Mouse_nNext,
	Java_org_lwjgl_input_Mouse_nGetEventButton,
	Java_org_lwjgl_input_Mouse_nGetEventButtonState,
	Java_org_lwjgl_input_Mouse_nGetEventDX,
	Java_org_lwjgl_input_Mouse_nGetEventDY,
	Java_org_lwjgl_input_Mouse_nGetEventX,
	Java_org_lwjgl_input_Mouse_nGetEventY,
	Java_org_lwjgl_input_Mouse_nGetEventDWheel,
	Java_org_lwjgl_input_Mouse_nGetEventNanoseconds,
	Java_org_lwjgl_input_Mouse_nGetX,
	Java_org_lwjgl_input_Mouse_nGetY,
	Java_org_lwjgl_input_Mouse_nGetDX,
	Java_org_lwjgl_input_Mouse_nGetDY,
	Java_org_lwjgl_input_Mouse_nGetDWheel,
	Java_org_lwjgl_input_Mouse_nSetGrabbed,
	Java_org_lwjgl_input_Mouse_nSetCursorPosition,
	Java_org_lwjgl_input_Mouse_nIsInsideWindow,
	Java_org_lwjgl_DefaultSysImplementation_getPointerSize,
	Java_org_lwjgl_DefaultSysImplementation_getJNIVersion,
	Java_org_lwjgl_DefaultSysImplementation_setDebug,
	Java_org_lwjgl_opengl_LinuxDisplay_nLockAWT,
	Java_org_lwjgl_opengl_LinuxDisplay_nUnlockAWT,
	Java_org_lwjgl_opengl_LinuxDisplay_setErrorHandler,
	Java_org_lwjgl_opengl_LinuxDisplay_openDisplay,
	Java_org_lwjgl_opengl_LinuxDisplay_nInternAtom,
	Java_org_lwjgl_opengl_LinuxDisplay_nIsXrandrSupported,
	Java_org_lwjgl_opengl_LinuxDisplay_nIsXF86VidModeSupported,
	Java_org_lwjgl_opengl_LinuxDisplay_nGetDefaultScreen,
	Java_org_lwjgl_opengl_LinuxDisplay_nGetAvailableDisplayModes,
	Java_org_lwjgl_opengl_LinuxDisplay_nGetCurrentGammaRamp,
	Java_org_lwjgl_opengl_LinuxPeerInfo_createHandle,
	Java_org_lwjgl_opengl_GLContext_nLoadOpenGLLibrary,
	Java_org_lwjgl_opengl_LinuxDisplayPeerInfo_initDefaultPeerInfo,
	Java_org_lwjgl_opengl_LinuxDisplayPeerInfo_initDrawable,
	Java_org_lwjgl_opengl_AWTSurfaceLock_createHandle,
	Java_org_lwjgl_opengl_AWTSurfaceLock_lockAndInitHandle,
	Java_org_lwjgl_opengl_LinuxAWTGLCanvasPeerInfo_getScreenFromSurfaceInfo,
	Java_org_lwjgl_opengl_LinuxAWTGLCanvasPeerInfo_nInitHandle,
	Java_org_lwjgl_opengl_AWTSurfaceLock_nUnlock,
	Java_org_lwjgl_opengl_LinuxPeerInfo_nGetDrawable,
	Java_org_lwjgl_opengl_LinuxDisplay_nCreateWindow,
	Java_org_lwjgl_opengl_LinuxDisplay_mapRaised,
	Java_org_lwjgl_opengl_LinuxDisplay_nCreateBlankCursor,
	Java_org_lwjgl_opengl_LinuxDisplay_nSetTitle,
	Java_org_lwjgl_opengl_LinuxMouse_nGetButtonCount,
	Java_org_lwjgl_opengl_LinuxMouse_nQueryPointer,
	Java_org_lwjgl_opengl_LinuxMouse_nGetWindowHeight,
	Java_org_lwjgl_opengl_LinuxKeyboard_getModifierMapping,
	Java_org_lwjgl_opengl_LinuxKeyboard_nSetDetectableKeyRepeat,
	Java_org_lwjgl_opengl_LinuxKeyboard_openIM,
	Java_org_lwjgl_opengl_LinuxKeyboard_allocateComposeStatus,
	Java_org_lwjgl_opengl_LinuxContextImplementation_nCreate,
	Java_org_lwjgl_opengl_LinuxContextImplementation_nMakeCurrent,
	Java_org_lwjgl_opengl_LinuxContextImplementation_nIsCurrent,
	Java_org_lwjgl_opengl_GLContext_ngetFunctionAddress,
	Java_org_lwjgl_opengl_GL11_nglGetString,
	Java_org_lwjgl_opengl_GL11_nglGetIntegerv,
	Java_org_lwjgl_opengl_GL11_nglPixelStorei,
	Java_org_lwjgl_opengl_GL11_nglGetError,
	Java_org_lwjgl_opengl_LinuxContextImplementation_nSetSwapInterval,
	Java_org_lwjgl_opengl_GL11_nglClearColor,
	Java_org_lwjgl_opengl_GL11_nglClear,
	Java_org_lwjgl_opengl_GL11_nglSubmitCommands,
	Java_org_lwjgl_opengl_LinuxContextImplementation_nSwapBuffers,
	Java_org_lwjgl_opengl_LinuxEvent_getPending,
	Java_org_lwjgl_opengl_GL11_nglMatrixMode,
	Java_org_lwjgl_opengl_GL11_nglLoadIdentity,
	Java_org_lwjgl_opengl_GL11_nglOrtho,
	Java_org_lwjgl_opengl_GL11_nglTranslatef,
	Java_org_lwjgl_opengl_GL11_nglViewport,
	Java_org_lwjgl_opengl_GL11_nglDisable,
	Java_org_lwjgl_opengl_GL11_nglEnable,
	Java_org_lwjgl_opengl_GL11_nglGenTextures,
	Java_org_lwjgl_opengl_GL11_nglBindTexture,
	Java_org_lwjgl_opengl_GL11_nglTexParameteri,
	Java_org_lwjgl_opengl_GL11_nglTexImage2D,
	Java_org_lwjgl_opengl_GL11_nglTexCoordPointer,
	Java_org_lwjgl_opengl_GL11_nglEnableClientState,
	Java_org_lwjgl_opengl_GL11_nglColorPointer,
	Java_org_lwjgl_opengl_GL11_nglVertexPointer,
	Java_org_lwjgl_opengl_GL11_nglDrawArrays,
	Java_org_lwjgl_opengl_GL11_nglDisableClientState,
	Java_org_lwjgl_opengl_GL11_nglColor4f,
	Java_org_lwjgl_opengl_GL11_nglAlphaFunc,
	Java_org_lwjgl_opengl_GL11_nglGenLists,
	Java_org_lwjgl_opengl_GL11_nglListBase,
	Java_org_lwjgl_opengl_GL11_nglNewList,
	Java_org_lwjgl_opengl_GL11_nglEndList,
	Java_org_lwjgl_opengl_GL11_nglColor3f,
	Java_org_lwjgl_opengl_LinuxDisplay_nGetNativeCursorCapabilities,
	Java_org_lwjgl_opengl_GL11_nglShadeModel,
	Java_org_lwjgl_opengl_GL11_nglClearDepth,
	Java_org_lwjgl_opengl_GL11_nglDepthFunc,
	Java_org_lwjgl_opengl_GL11_nglCullFace,
	Java_org_lwjgl_opengl_GL11_nglIsEnabled,
	Java_org_lwjgl_opengl_GL11_nglPushAttrib,
	Java_org_lwjgl_opengl_GL11_nglPopAttrib,
	Java_org_lwjgl_opengl_GL11_nglPushMatrix,
	Java_org_lwjgl_opengl_GL11_nglPopMatrix,
	Java_org_lwjgl_opengl_GL11_nglMultMatrixf,
	Java_org_lwjgl_opengl_GL11_nglRotatef,
	Java_org_lwjgl_opengl_GL11_nglDepthMask,
	Java_org_lwjgl_opengl_GL11_nglBlendFunc,
	Java_org_lwjgl_opengl_GL11_nglColorMask,
	Java_org_lwjgl_opengl_GL11_nglCopyTexImage2D,
	Java_org_lwjgl_opengl_GL11_nglCopyTexSubImage2D,
	Java_org_lwjgl_opengl_GL11_nglScalef,
	Java_org_lwjgl_opengl_GL11_nglCallLists,
	Java_org_lwjgl_opengl_GL11_nglFlush,
	Java_org_lwjgl_opengl_GL11_nglTexSubImage2D,
	Java_org_lwjgl_opengl_GL11_nglGetFloatv,
	Java_org_lwjgl_opengl_GL11_nglFogfv,
	Java_org_lwjgl_opengl_GL11_nglNormal3f,
	Java_org_lwjgl_opengl_GL11_nglFogi,
	Java_org_lwjgl_opengl_GL11_nglFogf,
	Java_org_lwjgl_opengl_GL11_nglColorMaterial,
	Java_org_lwjgl_opengl_GL11_nglCallList,
	Java_org_lwjgl_opengl_GL13_nglActiveTexture,
	Java_org_lwjgl_opengl_GL11_nglLightfv,
	Java_org_lwjgl_opengl_GL11_nglLightModelfv,
	Java_org_lwjgl_opengl_GL11_nglNormalPointer,
	Java_org_lwjgl_opengl_GL13_nglMultiTexCoord2f,
	Java_org_lwjgl_opengl_GL13_nglClientActiveTexture,
	Java_org_lwjgl_opengl_GL11_nglScissor,
	Java_org_lwjgl_opengl_GL11_nglStencilFunc,
	Java_org_lwjgl_opengl_GL11_nglStencilOp,
	Java_org_lwjgl_opengl_GL11_nglVertex3fTexCoord,
	Java_org_lwjgl_opengl_GL11_nglAppendVertexBatch,
	Java_org_lwjgl_opengl_GL11_nglAppendVertexSingle,
	Java_org_lwjgl_opengl_GL11_nglAppendVertexPair,
	Java_org_lwjgl_opengl_GL11_nglAppendVertexQuad,
	Java_org_lwjgl_opengl_GL11_nglPointSize,
	Java_org_lwjgl_opengl_GL11_nglLineWidth,
	Java_org_lwjgl_opengl_GL11_nglPolygonOffset,
	Java_org_lwjgl_opengl_GL11_nglBegin,
	Java_org_lwjgl_opengl_GL11_nglTexCoord2f,
	Java_org_lwjgl_opengl_GL11_nglVertex3f,
	Java_org_lwjgl_opengl_GL11_nglEnd,
	Java_org_lwjgl_openal_AL_nCreate,
	Java_org_lwjgl_openal_AL10_initNativeStubs,
	Java_org_lwjgl_openal_ALC10_initNativeStubs,
	Java_org_lwjgl_openal_ALC10_nalcOpenDevice,
	Java_org_lwjgl_openal_AL_resetNativeStubs,
	Java_org_lwjgl_openal_AL_nDestroy,
	Java_org_lwjgl_opengl_LinuxEvent_createEventBuffer,
	Java_org_lwjgl_opengl_LinuxEvent_nNextEvent,
	Java_org_lwjgl_opengl_LinuxEvent_nGetWindow,
	Java_org_lwjgl_opengl_LinuxEvent_nGetType,
	Java_org_lwjgl_opengl_LinuxEvent_nFilterEvent,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonTime,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonRoot,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonXRoot,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonYRoot,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonX,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonY,
	Java_org_lwjgl_opengl_LinuxEvent_nGetFocusDetail,
	Java_org_lwjgl_opengl_LinuxEvent_nGetFocusMode,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonType,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonButton,
	Java_org_lwjgl_opengl_LinuxEvent_nGetButtonState,
	Java_org_lwjgl_opengl_LinuxDisplay_nGrabPointer,
	Java_org_lwjgl_opengl_LinuxDisplay_nUngrabPointer,
	Java_org_lwjgl_opengl_LinuxDisplay_nDefineCursor,
	Java_org_lwjgl_opengl_LinuxDisplay_getRootWindow,
	Java_org_lwjgl_opengl_LinuxDisplay_nSetWindowIcon,
	Java_org_lwjgl_opengl_LinuxMouse_nGetWindowWidth,
	Java_org_lwjgl_opengl_LinuxMouse_nSendWarpEvent,
	Java_org_lwjgl_opengl_LinuxMouse_nWarpCursor,
	Java_org_lwjgl_opengl_LinuxEvent_nSetWindow,
	Java_org_lwjgl_opengl_LinuxEvent_nSendEvent,
	Java_org_lwjgl_opengl_LinuxEvent_nGetKeyAddress,
	Java_org_lwjgl_opengl_LinuxEvent_nGetKeyTime,
	Java_org_lwjgl_opengl_LinuxEvent_nGetKeyType,
	Java_org_lwjgl_opengl_LinuxEvent_nGetKeyKeyCode,
	Java_org_lwjgl_opengl_LinuxEvent_nGetKeyState,
	Java_org_lwjgl_opengl_LinuxKeyboard_lookupKeysym,
	Java_org_lwjgl_opengl_LinuxKeyboard_lookupString,
}
