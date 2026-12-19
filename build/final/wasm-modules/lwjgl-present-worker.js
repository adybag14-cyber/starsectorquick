// This worker owns only the presentation layer. All simulation, drawing
// commands, GL state, input handling and resizing stay on the main thread.
let output;
self.onmessageerror = () => self.postMessage(-1);
self.onmessage = ({data}) => {
	try {
		if (data.canvas) {
			output = data.canvas.getContext('bitmaprenderer', {alpha: false, desynchronized: true});
			if (!output) throw new Error('Bitmap presentation unavailable');
			self.postMessage(0);
			return;
		}
		const {image, id} = data;
		if (image.width !== output.canvas.width) output.canvas.width = image.width;
		if (image.height !== output.canvas.height) output.canvas.height = image.height;
		output.transferFromImageBitmap(image);
		self.postMessage(id);
	} catch (error) {
		data.image?.close();
		self.postMessage(-1);
	}
};
