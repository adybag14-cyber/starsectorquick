// The Java VM can submit several frames during a single browser task. On
// fast displays, let a dedicated worker commit those frames independently.
function highRefresh() {
	return new Promise(resolve => {
		let first, count = 0, frame;
		const timer = setTimeout(() => {
			cancelAnimationFrame(frame);
			resolve(false);
		}, 250);
		function sample(time) {
			if (count === 0) first = time;
			if (count++ < 6) {
				frame = requestAnimationFrame(sample);
				return;
			}
			clearTimeout(timer);
			resolve(time > first && time - first < 6 * (1000 / 80));
		}
		frame = requestAnimationFrame(sample);
	});
}

export async function createPresenter(canvas, options) {
	const forced = window.__LWJGL_WORKER_PRESENTATION__;
	if (forced === false || !canvas.parentElement || typeof Worker !== 'function' ||
		typeof OffscreenCanvas !== 'function' || !canvas.transferControlToOffscreen ||
		!OffscreenCanvas.prototype.transferToImageBitmap) return null;
	if (forced !== true && (document.hidden || !(await highRefresh()))) return null;

	// Never transfer the input canvas. It stays usable for startup, input,
	// screenshots and fallback even after a worker error or a missed reply.
	const layer = document.createElement('canvas');
	layer.width = canvas.width;
	layer.height = canvas.height;
	layer.setAttribute('aria-hidden', 'true');
	layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none;visibility:hidden';
	const worker = new Worker(new URL('./lwjgl-present-worker.js', import.meta.url));
	const stats = {mode: 'starting', submitted: 0, acknowledged: 0, maxPending: 0, fallback: null};
	let stopped = false;
	let revealOn = 0;
	function stop(reason) {
		if (stopped) return;
		stopped = true;
		stats.mode = 'main';
		stats.fallback = reason;
		worker.terminate();
		layer.remove();
	}
	try {
		const ready = await new Promise(resolve => {
			const timer = setTimeout(() => resolve(false), 1500);
			function complete(ok) { clearTimeout(timer); resolve(ok); }
			worker.onmessage = event => complete(event.data === 0);
			worker.onerror = event => { event.preventDefault(); complete(false); };
			worker.onmessageerror = () => complete(false);
			const display = layer.transferControlToOffscreen();
			worker.postMessage({canvas: display}, [display]);
		});
		if (!ready) { stop('initialization'); return null; }

		const surface = new OffscreenCanvas(canvas.width, canvas.height);
		const gl = surface.getContext('webgl2', options);
		if (!gl) { stop('WebGL unavailable'); return null; }
		// Check that this WebGL implementation can produce a transferable
		// bitmap before committing the original canvas to a context type.
		surface.transferToImageBitmap().close();
		const main = canvas.getContext('bitmaprenderer', {alpha: false});
		if (!main) { stop('bitmap renderer unavailable'); return null; }
		worker.onerror = event => { event.preventDefault(); stop('worker error'); };
		worker.onmessageerror = () => stop('message error');
		worker.onmessage = ({data}) => {
			if (stopped) return;
			if (data !== stats.acknowledged + 1 || data > stats.submitted) {
				stop('invalid acknowledgement');
				return;
			}
			stats.acknowledged = data;
			// Replies from before a tab or scene change must not reveal an old frame.
			if (stats.mode === 'worker' && data === revealOn) {
				layer.style.visibility = 'visible';
			}
		};

		// Bound outstanding transfers by both frame count and pixel storage.
		// Never suspend Java waiting for the worker. If the queue fills, use
		// the same rendered image on the original canvas and retire the worker.
		function present() {
			if (gl.isContextLost()) return;
			const image = surface.transferToImageBitmap();
			const campaign = window.__STARSECTOR_RUNTIME_STATE__?.state === 'campaign';
			if (!stopped && campaign && !document.hidden) {
				const pending = stats.submitted - stats.acknowledged;
				// Allow up to six pending frames, aiming for 64 MiB of RGBA
				// storage and allowing at least double buffering at any size.
				const limit = Math.max(2, Math.min(6, Math.floor((64 * 1024 * 1024) / (4 * image.width * image.height))));
				if (pending >= limit) stop('backlog');
				else {
					try {
						if (!layer.isConnected) canvas.after(layer);
						const id = stats.submitted + 1;
						worker.postMessage({id, image}, [image]);
						if (stats.mode !== 'worker') revealOn = id;
						stats.submitted = id;
						stats.maxPending = Math.max(stats.maxPending, pending + 1);
						stats.mode = 'worker';
						return;
					} catch (_) {
						stop('transfer failed');
						if (!image.width) return; // Already detached. Resume on the next frame.
					}
				}
			}
			if (stats.mode === 'worker') layer.style.visibility = 'hidden';
			stats.mode = 'main';
			main.transferFromImageBitmap(image);
		}
		return {gl, surface, present, stats};
	} catch (error) {
		stop('initialization');
		throw error;
	}
}
