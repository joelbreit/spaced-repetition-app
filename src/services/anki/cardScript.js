/* global marked */
// Runs inside Anki, not in the app: it is exported (after marked's own code)
// as _flashcards-markdown.js in the media of every Anki package, and the
// note types' templates load it. It renders the Markdown in each
// `.fc-md` element the way the app does: GitHub flavored, single line
// breaks kept, raw HTML shown as text. Fields hold the Markdown HTML-escaped,
// with <br> for line breaks; tags Anki adds itself (cloze spans, images,
// formatting from its editor) are kept as HTML.
(function () {
	if (window.flashcardsMarkdown) return;

	var escapeHtml = function (text) {
		return text
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	};

	var md = new marked.Marked({ gfm: true, breaks: true });
	md.use({
		renderer: {
			// The app doesn't render raw HTML in Markdown: show it as text
			html: function (token) {
				return escapeHtml(token.text);
			},
		},
	});

	var decoder = document.createElement('textarea');

	function toMarkdown(html) {
		var tags = [];
		var text = html
			.replace(/<br\s*\/?>/gi, '\n')
			// Anki's editor puts lines in divs
			.replace(/<div[^>]*>/gi, '\n')
			.replace(/<\/div>/gi, '')
			// Keep the remaining tags out of Markdown's way
			.replace(/<[^>]+>/g, function (tag) {
				tags.push(tag);
				return 'FCTAG' + (tags.length - 1) + 'X';
			});
		decoder.innerHTML = text;
		return {
			text: decoder.value.replace(/\u00a0/g, ' ').replace(/^\n/, ''),
			tags: tags,
		};
	}

	function render() {
		var elements = document.querySelectorAll('.fc-md:not([data-rendered])');
		for (var i = 0; i < elements.length; i++) {
			var element = elements[i];
			var source = toMarkdown(element.innerHTML);
			element.innerHTML = md
				.parse(source.text)
				.replace(/FCTAG(\d+)X/g, function (match, index) {
					return source.tags[Number(index)];
				});
			element.setAttribute('data-rendered', '');
		}
	}

	window.flashcardsMarkdown = { render: render };
})();
