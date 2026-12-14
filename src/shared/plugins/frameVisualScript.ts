/**
 * Trusted bridge code for moving a cursor and picking words in a card body
 * by keys, Vim's normal and visual modes (docs/keyboard.md, "Selecting words
 * by keys"), spliced into `FRAME_BRIDGE_SCRIPT` (./frameScript.ts) after the
 * annotation and find scripts, whose `annotation`, `selectedAnnotation`,
 * `finding` and form/question helpers it reads.
 *
 * Only the host starts or moves the cursor, with its `visual`, `cursor-key`,
 * `cursor-scroll`, `cursor-question` and `move` messages (all accepted only
 * from `window.parent` for the current `documentId`). While visual mode holds
 * frame focus, only a trusted non-composing key or the host's own `move`
 * moves or acts on it, so a card's script can do neither; `y` copies with
 * the browser's own copy command inside that trusted key's activation.
 *
 * The bridge posts only the cursor or selection end's box, mode, option count
 * and focus-return signal — never words.
 */
export const FRAME_VISUAL_SCRIPT = `
  var visual = { on: false, mode: "off", vim: false, page: 400, a: null, c: null, goal: null, caret: null, cursor: null, kept: null, clicked: null, typingFrom: null, typingField: null };
  var VISUAL_ANY = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "first", End: "last", PageUp: "page-up", PageDown: "page-down" };
  var VISUAL_VIM = { w: "word", b: "back", e: "end", "0": "line-start", "$": "line-end", "{": "part-back", "}": "part", o: "swap" };
  var VISUAL_PARTS = "p,li,dt,dd,pre,blockquote,h1,h2,h3,h4,h5,h6,figcaption,summary,td,th,legend,label";
  function visualWords() {
    var walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    var node, text = "", nodes = [], starts = [], block = null, shown = new Map();
    while ((node = walk.nextNode())) {
      var element = node.parentElement;
      if (!element || !node.data) continue;
      var ok = shown.get(element);
      // A charted option's label sits in a clipped 1 px box; its words on the chart stand for it.
      if (ok === undefined) { ok = findShown(element) && element.getClientRects().length > 0 && !element.closest("[data-inf-tradeoff-charted]"); shown.set(element, ok); }
      if (!ok) continue;
      // The line break between two blocks lays out at no size, and a cursor drawn there is a 0 px block at the body's top-left.
      if (!/\\S/.test(node.data)) { var drawn = document.createRange(); drawn.selectNodeContents(node); if (!drawn.getClientRects().length) continue; }
      var at = element.closest(FIND_BLOCK);
      if (nodes.length && at !== block) text += "\\n";
      block = at;
      nodes.push(node);
      starts.push(text.length);
      text += node.data;
    }
    return { text: text, nodes: nodes, starts: starts };
  }
  function visualHas(words, i) {
    for (var k = 0; k < words.nodes.length; k++) {
      if (i < words.starts[k]) return false;
      if (i < words.starts[k] + words.nodes[k].data.length) return true;
    }
    return false;
  }
  // The nearest character at or after i (step 1), or at or before it (step -1).
  function visualChar(words, i, step) {
    for (var at = i; at >= 0 && at < words.text.length; at += step) if (visualHas(words, at)) return at;
    return null;
  }
  function visualPoint(words, i) {
    for (var k = 0; k < words.nodes.length; k++) {
      var end = words.starts[k] + words.nodes[k].data.length;
      if (i >= words.starts[k] && i <= end) return { node: words.nodes[k], offset: i - words.starts[k] };
    }
    return null;
  }
  // The index a DOM boundary falls at: in a text node read, or the first read after it.
  function visualIndex(words, node, offset) {
    var k = words.nodes.indexOf(node);
    if (k >= 0) return words.starts[k] + Math.min(offset, node.data.length);
    var range = document.createRange();
    try { range.setStart(node, offset); } catch (e) { return null; }
    for (k = 0; k < words.nodes.length; k++) if (range.comparePoint(words.nodes[k], 0) >= 0) return words.starts[k];
    return words.text.length;
  }
  function visualAfter(words, i) {
    var code = words.text.charCodeAt(i);
    return code >= 0xd800 && code <= 0xdbff ? i + 2 : i + 1;
  }
  function visualIndexOf(words, point) {
    return point && point.node.isConnected ? visualIndex(words, point.node, point.offset) : null;
  }
  function visualSegments(words) {
    var out = [];
    if (globalThis.Intl && Intl.Segmenter) {
      var segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(words.text);
      for (var part of segments) if (/\\S/.test(part.segment)) out.push([part.index, part.index + part.segment.length]);
    } else {
      var run = /\\S+/g, found;
      while ((found = run.exec(words.text))) out.push([found.index, found.index + found[0].length]);
    }
    return out;
  }
  function visualLineMove(words, i, direction, granularity) {
    var point = visualPoint(words, i), selection = window.getSelection();
    if (!point || !selection) return null;
    selection.collapse(point.node, point.offset);
    selection.modify("move", direction, granularity);
    return visualIndex(words, selection.focusNode, selection.focusOffset);
  }
  function visualCharBox(words, i) {
    var start = visualPoint(words, i), end = visualPoint(words, visualAfter(words, i));
    if (!start || !end) return null;
    var range = document.createRange();
    range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
    var rects = range.getClientRects();
    return rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  }
  function visualPartStarts(words) {
    var parts = annotationParts();
    if (!parts.length) parts = Array.from(document.body.querySelectorAll(VISUAL_PARTS)).filter(function (el) { return el.getClientRects().length; });
    var starts = [];
    parts.forEach(function (el) {
      var range = document.createRange(); range.selectNodeContents(el);
      var at = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
      if (at !== null && starts.indexOf(at) < 0) starts.push(at);
    });
    return starts.sort(function (x, y) { return x - y; });
  }
  // Vertical step that preserves visual.goal across shorter lines, as Vim's j and k do.
  function visualLineStep(words, c, dir) {
    var here = visualCharBox(words, c);
    var goalX = visual.goal !== null ? visual.goal : (here ? here.left + here.width / 2 : null);
    var target = null;
    var moved = visualLineMove(words, c, dir < 0 ? "backward" : "forward", "line");
    if (moved !== null) {
      // When selection.modify lands at the end of a shorter block, moved points at the "\\n" after it: step back onto that line.
      var cand = visualHas(words, moved)
        ? moved
        : moved > 0 && visualHas(words, moved - 1)
          ? moved - 1
          : visualChar(words, moved, 1);
      if (cand !== null && cand !== c) {
        var cBox = visualCharBox(words, cand);
        // An empty box reads top 0, which always passes going up.
        if (cBox && cBox.height && (!here || (dir > 0 ? cBox.top >= here.top + 4 : cBox.top <= here.top - 4))) target = cand;
      }
    }
    if (target === null && here) {
      for (var j = c + dir; j >= 0 && j < words.text.length; j += dir) {
        if (!visualHas(words, j)) continue;
        var jBox = visualCharBox(words, j);
        if (!jBox || !jBox.height) continue;
        if (dir > 0 ? jBox.top >= here.top + 4 : jBox.top <= here.top - 4) { target = j; break; }
      }
    }
    if (target === null) { visual.goal = goalX; return c; }
    var tBox = visualCharBox(words, target);
    if (!tBox || goalX === null) { visual.goal = goalX; return target; }
    var best = target, bestGap = Math.abs(tBox.left + tBox.width / 2 - goalX);
    for (var s = -1; s <= 1; s += 2) {
      for (var k = target + s; k >= 0 && k < words.text.length; k += s) {
        if (!visualHas(words, k)) { if (words.text[k] === "\\n") break; continue; }
        var kBox = visualCharBox(words, k);
        if (!kBox || Math.abs(kBox.top - tBox.top) >= 4) break;
        var gap = Math.abs(kBox.left + kBox.width / 2 - goalX);
        if (gap < bestGap) { bestGap = gap; best = k; }
      }
    }
    visual.goal = goalX;
    return best;
  }
  function visualSolid(words, from, step) {
    for (var at = from; at >= 0 && at < words.text.length; at += step) {
      if (visualHas(words, at) && /\\S/.test(words.text[at])) return at;
    }
    return visualChar(words, from, step);
  }
  function visualMoveTo(words, c, how) {
    var first = visualSolid(words, 0, 1), last = visualSolid(words, words.text.length - 1, -1), to = null, i;
    if (how !== "up" && how !== "down") visual.goal = null;
    if (how === "left") to = visualChar(words, c - 1, -1);
    else if (how === "right") to = visualChar(words, visualAfter(words, c), 1);
    else if (how === "first") to = first;
    else if (how === "last") to = last;
    else if (how === "up" || how === "down") {
      to = visualLineStep(words, c, how === "down" ? 1 : -1);
    } else if (how === "page-up" || how === "page-down") {
      var from = visualCharBox(words, c), at = c, dir = how === "page-down" ? 1 : -1;
      for (i = 0; i < 400; i++) {
        var next = visualLineStep(words, at, dir);
        if (next === null || next === at) break;
        at = next;
        var box = visualCharBox(words, at);
        if (from && box && Math.abs(box.top - from.top) >= visual.page) break;
      }
      visual.goal = null;
      to = at;
    } else if (how === "line-start") {
      var start = visualLineMove(words, c, "backward", "lineboundary");
      to = start === null ? null : visualChar(words, start, 1);
    } else if (how === "line-end") {
      var end = visualLineMove(words, visualAfter(words, c), "forward", "lineboundary");
      to = end === null ? null : visualChar(words, end - 1, -1);
    } else if (how === "word" || how === "back" || how === "end") {
      var segments = visualSegments(words);
      for (i = 0; i < segments.length; i++) {
        if (how === "word" && segments[i][0] > c) { to = segments[i][0]; break; }
        if (how === "end" && segments[i][1] - 1 > c) { to = segments[i][1] - 1; break; }
        if (how === "back" && segments[i][0] < c) to = segments[i][0];
      }
      if (to === null) to = how === "back" ? first : last;
      else to = visualChar(words, to, how === "end" ? -1 : 1);
    } else if (how === "part" || how === "part-back") {
      var parts = visualPartStarts(words);
      for (i = 0; i < parts.length; i++) {
        if (how === "part" && parts[i] > c) { to = parts[i]; break; }
        if (how === "part-back" && parts[i] < c) to = parts[i];
      }
      if (to === null) to = how === "part" ? last : first;
    }
    return to === null ? c : to;
  }
  function cursorReachableOptions(name, kind) {
    var options = [], all = document.getElementsByName(name);
    for (var i = 0; i < all.length; i++) if (kindOf(all[i]) === kind && reachable(all[i])) options.push(all[i]);
    return options;
  }
  function cursorOptionAt(words, c) {
    var pt = visualPoint(words, c), el = pt && pt.node.parentElement;
    if (!el) return null;
    var label = el.closest("label");
    var ctrl = label && label.control ? label.control : null;
    if (!ctrl) {
      var mark = el.closest("[data-inf-tradeoff-pick]");
      if (mark) ctrl = tradeoffChoice(mark);
    }
    if (!ctrl) {
      var part = el.closest("[data-inf-plan-part]");
      if (part) ctrl = part.querySelector('input[type="checkbox"], input[type="radio"]');
    }
    if (!ctrl || !ctrl.name || !reachable(ctrl)) return null;
    var kind = kindOf(ctrl);
    if (kind !== "radio" && kind !== "checkbox") return null;
    return { control: ctrl, kind: kind, name: ctrl.name, options: cursorReachableOptions(ctrl.name, kind) };
  }
  function cursorQuestionAt(words, c) {
    var opt = cursorOptionAt(words, c);
    var list = askable();
    if (opt) {
      for (var i = 0; i < list.length; i++) if (list[i].name === opt.name) return { index: i, group: list[i], opt: opt };
    }
    var pt = visualPoint(words, c), el = pt && pt.node.parentElement;
    if (!el) return null;
    var label = el.closest("label");
    if (label && label.control && label.control.name) {
      for (var j = 0; j < list.length; j++) if (list[j].name === label.control.name) return { index: j, group: list[j], opt: null };
    }
    var holder = el.closest('fieldset, [role="group"], [role="radiogroup"]');
    if (holder) {
      for (var k = 0; k < list.length; k++) {
        if (list[k].controls.some(function (ctrl) { return holderOf(ctrl) === holder; })) return { index: k, group: list[k], opt: null };
      }
    }
    return null;
  }
  function cursorFieldAt(words, c) {
    var opt = cursorOptionAt(words, c);
    if (opt && isWriteIn(opt.control) && opt.control.checked) {
      var wf = form.fields.get(opt.control);
      if (wf && !wf.hidden && !wf.disabled) return wf;
    }
    var pt = visualPoint(words, c), el = pt && pt.node.parentElement;
    if (!el) return null;
    var label = el.closest("label");
    var ctrl = label && label.control ? label.control : el.closest("input, textarea, select");
    if (!ctrl || ctrl.disabled || boxless(ctrl)) return null;
    var kind = kindOf(ctrl);
    if (kind === "text" || kind === "select") return ctrl;
    return null;
  }
  function cursorActionAt(words, c) {
    var pt = visualPoint(words, c), el = pt && pt.node.parentElement;
    if (!el) return null;
    return el.closest("a[href], button, [data-inf-action], [data-inf-draft], [data-inf-log], [data-inf-task], [data-inf-entry], summary");
  }
  // The words a tradeoff chart draws for a charted option, where the cursor lands in its place.
  function chartMarkOf(control) {
    if (!control.hasAttribute("data-inf-tradeoff-charted")) return null;
    var scope = control.closest("fieldset") || document;
    var marks = scope.querySelectorAll("[data-inf-tradeoff-pick]");
    for (var i = 0; i < marks.length; i++) if (tradeoffChoice(marks[i]) === control) return marks[i].querySelector("[data-inf-tradeoff-words]") || marks[i];
    return null;
  }
  function cursorControlStart(words, control) {
    var target = chartMarkOf(control) || (control.labels && control.labels[0]) || holderOf(control) || control;
    var range = document.createRange();
    range.selectNodeContents(target);
    var idx = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
    if (idx !== null) {
      while (idx < words.text.length && visualHas(words, idx) && !/\\S/.test(words.text[idx])) idx++;
      if (visualHas(words, idx)) return idx;
    }
    return visualChar(words, 0, 1);
  }
  // Draw the solid --accent cursor block at character c; focus stays on the card or its body.
  function cursorDraw(words, c, extra) {
    if (visual.caret) { visual.caret.remove(); visual.caret = null; }
    var selection = window.getSelection();
    if (selection && selection.rangeCount && !selection.isCollapsed) selection.removeAllRanges();
    var pt = visualPoint(words, c), box = visualCharBox(words, c);
    if (!pt || !box) return false;
    visual.on = true; visual.mode = "cursor"; visual.a = null; visual.c = pt;
    if (!visual.cursor) {
      visual.cursor = document.createElement("div");
      visual.cursor.setAttribute("data-inf-cursor", "");
      visual.cursor.setAttribute("aria-hidden", "true");
      document.documentElement.appendChild(visual.cursor);
    }
    var parentEl = pt.node.parentElement;
    var style = visual.cursor.style;
    style.left = box.left + window.scrollX + "px";
    style.top = box.top + window.scrollY + "px";
    style.width = Math.max(box.width, 6) + "px";
    style.height = box.height + "px";
    style.lineHeight = box.height + "px";
    if (parentEl) {
      var cs = getComputedStyle(parentEl);
      style.fontFamily = cs.fontFamily;
      style.fontSize = cs.fontSize;
      style.fontWeight = cs.fontWeight;
    }
    var ch = words.text.slice(c, visualAfter(words, c));
    visual.cursor.textContent = /\\S/.test(ch) ? ch : " ";
    var opt = cursorOptionAt(words, c);
    var fld = !form.locked ? cursorFieldAt(words, c) : null;
    var msg = { type: "visual-moved", top: Math.max(0, box.top + window.scrollY), height: Math.max(0, box.height), mode: "cursor", options: opt ? Math.min(opt.options.length, 9) : 0, field: !!(fld && fld.tagName !== "SELECT") };
    if (extra && extra.focus) msg.focus = extra.focus;
    if (extra && extra.carry) msg.carry = true;
    post(msg);
    return true;
  }
  // The selection drawn from the two characters, each inside it, its moving end at c.
  function visualDraw(words, a, c, extra) {
    if (visual.cursor) { visual.cursor.remove(); visual.cursor = null; }
    var selection = window.getSelection();
    var base = visualPoint(words, c >= a ? a : visualAfter(words, a));
    var extent = visualPoint(words, c >= a ? visualAfter(words, c) : c);
    if (!selection || !base || !extent) return false;
    selection.setBaseAndExtent(base.node, base.offset, extent.node, extent.offset);
    visual.on = true; visual.mode = "visual";
    visual.a = visualPoint(words, a); visual.c = visualPoint(words, c);
    var box = visualCharBox(words, c);
    if (!visual.caret) {
      visual.caret = document.createElement("div");
      visual.caret.setAttribute("data-inf-visual-caret", "");
      visual.caret.setAttribute("aria-hidden", "true");
      document.documentElement.appendChild(visual.caret);
    }
    if (box) {
      var style = visual.caret.style;
      style.left = (c >= a ? box.right : box.left - 2) + window.scrollX + "px";
      style.top = box.top + window.scrollY + "px";
      style.height = box.height + "px";
      var msg = { type: "visual-moved", top: Math.max(0, box.top + window.scrollY), height: Math.max(0, box.height), mode: "visual", options: 0 };
      if (extra && extra.focus) msg.focus = extra.focus;
      post(msg);
    }
    selectedAnnotation();
    return true;
  }
  // Words an earlier mode left selected are not the pointer's: v starts on the find match or the words in view instead.
  function visualKeptStill(range) {
    var kept = visual.kept;
    return !!kept && kept.compareBoundaryPoints(Range.START_TO_START, range) === 0 && kept.compareBoundaryPoints(Range.END_TO_END, range) === 0;
  }
  function visualNodeBox(node) {
    var range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  }
  // Scan in document order, not by halving: side-by-side columns or SVG labels put later nodes higher,
  // so box edges are not sorted by node order.
  // visualWords already reads every element's box, so one more box per node keeps the same order of cost.
  function visualFirstInView(words, top) {
    for (var k = 0; k < words.nodes.length; k++) {
      if (visualNodeBox(words.nodes[k]).bottom <= top) continue;
      var start = words.starts[k], end = start + words.nodes[k].data.length;
      for (var i = start; i < end; i++) {
        if (!/\\S/.test(words.text[i])) continue;
        var box = visualCharBox(words, i);
        if (box && box.bottom > top) return i;
      }
    }
    return visualSolid(words, 0, 1);
  }
  function visualLastInView(words, bottom) {
    for (var k = words.nodes.length - 1; k >= 0; k--) {
      if (visualNodeBox(words.nodes[k]).top > bottom) continue;
      var start = words.starts[k], end = start + words.nodes[k].data.length;
      for (var i = end - 1; i >= start; i--) {
        if (!/\\S/.test(words.text[i])) continue;
        var box = visualCharBox(words, i);
        if (box && box.bottom <= bottom) return i;
      }
    }
    return visualSolid(words, 0, 1);
  }
  function visualStart(data) {
    var words = visualWords(), a = null, c = null;
    var wantMode = data.mode === "cursor" ? "cursor" : "visual";
    visual.vim = data.vim === true;
    visual.page = Number(data.page) > 0 ? Number(data.page) : 400;
    visual.goal = null;
    visual.typingFrom = null; visual.typingField = null;
    if (wantMode === "cursor" && data.atWordsEnd === true) {
      var keptEnd = visual.kept && visual.kept.endContainer.isConnected ? visual.kept : null;
      if (keptEnd) {
        c = visualChar(words, visualIndex(words, keptEnd.endContainer, keptEnd.endOffset) - 1, -1);
      }
      if (c === null) {
        var selEnd = window.getSelection();
        if (selEnd && selEnd.rangeCount && document.body && document.body.contains(selEnd.anchorNode)) {
          var sr = selEnd.getRangeAt(0);
          c = visualChar(words, visualIndex(words, sr.endContainer, sr.endOffset) - 1, -1);
        }
      }
      if (c === null) c = visualFirstInView(words, Number(data.top) || 0);
      visual.kept = null;
      visual.clicked = null;
      if (c === null) { post({ type: "visual-exit" }); return; }
      cursorDraw(words, c);
      return;
    }
    if (wantMode === "visual" && visual.mode === "cursor") {
      var curAt = visualIndexOf(words, visual.c);
      if (curAt !== null && visualHas(words, curAt)) {
        a = curAt;
        c = data.initialMove ? visualMoveTo(words, curAt, data.initialMove) : curAt;
        if (document.activeElement === document.body || !document.activeElement) { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); }
        visualDraw(words, a, c, { focus: "frame" });
        return;
      }
    }
    var selection = window.getSelection();
    var lit = annotation.mode && annotation.current && !annotation.current.span ? document.querySelector('[data-inf-target="' + annotation.current.start + '"]') : null;
    if (lit) {
      var part = document.createRange(); part.selectNodeContents(lit);
      a = c = visualChar(words, visualIndex(words, part.startContainer, part.startOffset), 1);
      // Point at hands over to the words: it ends as its own Escape ends it.
      annotation.mode = false; annotation.current = null; paintAnnotations();
      post({ type: "point-exit" });
    } else if (wantMode === "visual" && selection && selection.rangeCount && !selection.isCollapsed && document.body && document.body.contains(selection.anchorNode) && !visualKeptStill(selection.getRangeAt(0))) {
      var range = selection.getRangeAt(0);
      var low = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
      var high = visualChar(words, visualIndex(words, range.endContainer, range.endOffset) - 1, -1);
      var backward = selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
      a = backward ? high : low; c = backward ? low : high;
    } else if (wantMode === "visual" && finding.current && finding.current.startContainer.isConnected) {
      a = visualChar(words, visualIndex(words, finding.current.startContainer, finding.current.startOffset), 1);
      c = visualChar(words, visualIndex(words, finding.current.endContainer, finding.current.endOffset) - 1, -1);
    } else if (visual.clicked && visual.clicked.node.isConnected) {
      var cl = visualIndexOf(words, visual.clicked);
      a = c = cl !== null ? visualChar(words, cl, 1) : null;
    } else if (selection && selection.rangeCount && selection.isCollapsed && document.body && document.body.contains(selection.anchorNode) && !visualKeptStill(selection.getRangeAt(0))) {
      var cr = selection.getRangeAt(0);
      a = c = visualChar(words, visualIndex(words, cr.startContainer, cr.startOffset), 1);
    }
    if (a === null || c === null) {
      a = c = visualFirstInView(words, Number(data.top) || 0);
    }
    if (a === null || c === null) { post({ type: "visual-exit" }); return; }
    visual.clicked = null;
    if (wantMode === "cursor") {
      if (data.initialMove) c = visualMoveTo(words, c, data.initialMove);
      cursorDraw(words, c);
      return;
    }
    if (document.activeElement === document.body || !document.activeElement) { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); }
    visualDraw(words, a, c);
  }
  function visualLeaveToCursor(atIndex) {
    var words = visualWords();
    var c = atIndex !== undefined && atIndex !== null ? atIndex : visualIndexOf(words, visual.c);
    if (visual.caret) { visual.caret.remove(); visual.caret = null; }
    window.getSelection()?.removeAllRanges();
    if (annotation.current && annotation.current.span) { annotation.current = null; paintAnnotations(); }
    visual.kept = null;
    visual.goal = null;
    if (c === null || !visualHas(words, c)) { visualEnd(false, true); return; }
    cursorDraw(words, c, { focus: "card" });
  }
  // keep: the selection stays drawn, as when / opens find or the note popover opens.
  function visualEnd(keep, tell) {
    if (!visual.on) return;
    visual.on = false; visual.mode = "off"; visual.a = null; visual.c = null; visual.goal = null;
    if (visual.caret) { visual.caret.remove(); visual.caret = null; }
    if (visual.cursor) { visual.cursor.remove(); visual.cursor = null; }
    var selection = window.getSelection();
    visual.kept = keep && selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (!keep) {
      window.getSelection()?.removeAllRanges();
      if (annotation.current && annotation.current.span) { annotation.current = null; paintAnnotations(); }
    }
    if (tell) post({ type: "visual-exit" });
  }
  // n and N: in visual mode, moving end jumps to match's end; in cursor mode, cursor jumps to match's start.
  function visualToMatch(range) {
    var words = visualWords();
    if (visual.mode === "cursor") {
      var start = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
      if (start !== null) { visual.goal = null; cursorDraw(words, start); }
      return;
    }
    var a = visualIndexOf(words, visual.a);
    var c = visualChar(words, visualIndex(words, range.endContainer, range.endOffset) - 1, -1);
    if (a === null || c === null) return;
    visualDraw(words, a, c);
  }
  // V: Point at lights the part holding the cursor or moving end, and the mode ends there.
  function visualToPart() {
    var point = visual.c, el = point && point.node.isConnected ? annotationPart(point.node, true) : null;
    visualEnd(false, true);
    if (!el) return;
    annotation.index = annotationParts().indexOf(el);
    annotation.current = { start: Number(el.getAttribute("data-inf-target")) };
    paintAnnotations();
    el.scrollIntoView({ block: "nearest" });
  }
  function visualAct(how) {
    var words = visualWords();
    if (visual.mode === "cursor") {
      var cur = visualIndexOf(words, visual.c);
      if (cur === null || !visualHas(words, cur)) { visualEnd(false, true); return; }
      cursorDraw(words, visualMoveTo(words, cur, how));
      return;
    }
    var a = visualIndexOf(words, visual.a), c = visualIndexOf(words, visual.c);
    if (a === null || c === null || !visualHas(words, a) || !visualHas(words, c)) { visualEnd(false, true); return; }
    if (how === "swap") { visual.goal = null; visualDraw(words, c, a); }
    else visualDraw(words, a, visualMoveTo(words, c, how));
  }
  function cursorEnterTyping(words, field, fromIndex) {
    visual.typingFrom = visualPoint(words, fromIndex);
    visual.typingField = field;
    field.focus({ preventScroll: true });
    var rect = field.getBoundingClientRect();
    post({ type: "visual-moved", top: Math.max(0, rect.top + window.scrollY), height: Math.max(0, rect.height), focus: "frame" });
    visualEnd(false, true);
  }
  function cursorStepQuestion(step, fromButtons, top, focusCard) {
    var list = askable();
    if (!list.length) return;
    var words = visualWords();
    var to = -1;
    if (fromButtons) {
      to = step > 0 ? 0 : list.length - 1;
    } else {
      var cur = visual.mode === "cursor" ? visualIndexOf(words, visual.c) : null;
      var qHere = cur !== null ? cursorQuestionAt(words, cur) : null;
      if (qHere) {
        to = qHere.index + step;
      } else {
        var from = cur !== null ? cur : visualFirstInView(words, Number(top) || 0);
        if (step > 0) {
          to = list.length;
          for (var i = 0; i < list.length; i++) {
            var s = cursorControlStart(words, landing(list[i]));
            if (s !== null && from !== null && s > from) { to = i; break; }
          }
          if (to === list.length && cur === null) to = 0;
        } else {
          to = 0;
          for (var j = list.length - 1; j >= 0; j--) {
            var p = cursorControlStart(words, landing(list[j]));
            if (p !== null && from !== null && p < from) { to = j; break; }
          }
        }
      }
    }
    if (to >= list.length) {
      post({ type: "visual-moved", top: 0, height: 0, focus: "buttons" });
      visualEnd(false, true);
      return;
    }
    if (to < 0) to = 0;
    var group = list[to];
    form.current = group.name;
    var control = landing(group);
    for (var ancestor = control.parentElement; ancestor; ancestor = ancestor.parentElement) if (ancestor.tagName === "DETAILS") ancestor.open = true;
    resize();
    words = visualWords();
    var landAt = cursorControlStart(words, control);
    if (landAt === null) return;
    visual.goal = null;
    cursorDraw(words, landAt, fromButtons || focusCard ? { focus: "card" } : undefined);
  }
  function cursorScroll(data) {
    if (visual.mode !== "cursor") return;
    var words = visualWords(), c = visualIndexOf(words, visual.c);
    if (c === null) return;
    var box = visualCharBox(words, c);
    var top = Number(data.top) || 0, page = Number(data.page) > 0 ? Number(data.page) : visual.page;
    if (box && box.top >= top - 1 && box.bottom <= top + page + 1) return;
    var next = null;
    if (!box || box.top < top - 1) {
      next = visualFirstInView(words, top);
    } else {
      next = visualLastInView(words, top + page + 1);
      if (next !== null) {
        var lineTop = visualCharBox(words, next).top;
        while (next > 0 && visualHas(words, next - 1)) {
          var pb = visualCharBox(words, next - 1);
          if (!pb || Math.abs(pb.top - lineTop) >= 4) break;
          next--;
        }
      }
    }
    if (next !== null) { visual.goal = null; cursorDraw(words, next, { carry: true }); }
  }
  // A cursor key sent by the window while focus stays on the card or its body.
  function cursorKey(data) {
    if (visual.mode !== "cursor") return;
    if (Number(data.page) > 0) visual.page = Number(data.page);
    var words = visualWords(), c = visualIndexOf(words, visual.c);
    if (c === null || !visualHas(words, c)) { visualEnd(false, true); return; }
    var key = data.key, shift = data.shift === true, repeat = data.repeat === true;
    if (key === "Escape") { if (!repeat) visualEnd(false, true); return; }
    if (shift && (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown")) {
      var next = visualMoveTo(words, c, VISUAL_ANY[key]);
      if (document.activeElement === document.body || !document.activeElement) { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); }
      visualDraw(words, c, next, { focus: "frame" });
      return;
    }
    if (key.length === 1 && key >= "1" && key <= "9" && !form.locked) {
      var qInfo = cursorQuestionAt(words, c);
      if (qInfo) {
        var kind = qInfo.opt ? qInfo.opt.kind : (qInfo.group.controls[0] ? kindOf(qInfo.group.controls[0]) : "");
        if (kind === "radio" || kind === "checkbox") {
          var opts = cursorReachableOptions(qInfo.group.name, kind);
          var chosen = opts[Number(key) - 1];
          if (chosen) {
            if (!repeat) {
              if (kind === "checkbox" || !chosen.checked) chosen.click();
            }
            var dest = cursorControlStart(words, chosen);
            if (isWriteIn(chosen) && chosen.checked) {
              var wf = form.fields.get(chosen);
              if (wf) { cursorEnterTyping(words, wf, dest !== null ? dest : c); return; }
            }
            if (dest !== null) cursorDraw(words, dest);
            return;
          }
        }
      }
    }
    var opt = cursorOptionAt(words, c);
    if (key === " " && opt && !form.locked) {
      if (!repeat) {
        if (opt.kind === "checkbox" || !opt.control.checked) opt.control.click();
        if (isWriteIn(opt.control) && opt.control.checked) {
          var swf = form.fields.get(opt.control);
          if (swf) { cursorEnterTyping(words, swf, c); return; }
        }
      }
      cursorDraw(words, c);
      return;
    }
    if (key === "Enter") {
      if (repeat) return;
      if (opt && !form.locked) {
        if (opt.kind === "checkbox") { cursorStepQuestion(1, false, data.top); return; }
        if (!opt.control.checked) opt.control.click();
        if (isWriteIn(opt.control)) {
          var ewf = form.fields.get(opt.control);
          if (ewf) { cursorEnterTyping(words, ewf, c); return; }
        }
        cursorStepQuestion(1, false, data.top);
        return;
      }
      var field = cursorFieldAt(words, c);
      if (field && !form.locked) {
        if (field.tagName === "SELECT") {
          cursorEnterTyping(words, field, c);
          try { if (typeof field.showPicker === "function") field.showPicker(); } catch (e) {}
        } else {
          cursorEnterTyping(words, field, c);
        }
        return;
      }
      var action = cursorActionAt(words, c);
      if (action) {
        if (action.matches("a[href], [data-inf-task], [data-inf-entry], [data-inf-log]")) {
          var ar = action.getBoundingClientRect();
          post({ type: "visual-moved", top: Math.max(0, ar.top + window.scrollY), height: Math.max(0, ar.height), focus: "frame" });
          action.click();
          cursorDraw(words, c, { focus: "card" });
        } else {
          action.click();
        }
        return;
      }
      return;
    }
    if (key === "i" && !form.locked) {
      var iField = cursorFieldAt(words, c);
      if (iField && iField.tagName !== "SELECT") {
        if (!repeat) cursorEnterTyping(words, iField, c);
        return;
      }
    }
    var how = VISUAL_ANY[key] || (visual.vim && Object.prototype.hasOwnProperty.call(VISUAL_VIM, key) ? VISUAL_VIM[key] : null);
    if (!how && key === "h") how = "left";
    else if (!how && key === "j") how = "down";
    else if (!how && key === "k") how = "up";
    else if (!how && key === "l") how = "right";
    else if (!how && key === "G") how = "last";
    if (how && how !== "swap") visualAct(how);
  }
  // A movement command's key from the host, while the mode is on (pressMove).
  function visualMove(key) {
    if (key === "Escape") {
      if (visual.mode === "visual") visualLeaveToCursor();
      else visualEnd(false, true);
    } else if (VISUAL_ANY[key]) visualAct(VISUAL_ANY[key]);
  }
  window.addEventListener("keydown", function (event) {
    if (!event.isTrusted || event.isComposing) return;
    // Returning from typing in a field entered from the cursor: Esc puts the cursor back; Enter in a one-line field goes on.
    if (visual.typingField && event.target === visual.typingField) {
      var tk = event.key;
      if (tk === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) {
          var fromPt = visual.typingFrom, fld = visual.typingField;
          visual.typingFrom = null; visual.typingField = null;
          fld.blur();
          var tWords = visualWords(), backAt = visualIndexOf(tWords, fromPt);
          cursorDraw(tWords, backAt !== null ? backAt : visualChar(tWords, 0, 1), { focus: "card" });
        }
        return;
      }
      if (tk === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && visual.typingField.tagName !== "TEXTAREA") {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) {
          var efld = visual.typingField;
          visual.typingFrom = null; visual.typingField = null;
          efld.blur();
          cursorStepQuestion(1, false, 0, true);
        }
        return;
      }
      return;
    }
    if (visual.mode !== "visual" || event.composedPath().some(typingControl)) return;
    var key = event.key, bare = !event.metaKey && !event.ctrlKey && !event.altKey, how = null;
    if (key === "Escape" || (event.ctrlKey && !event.metaKey && !event.altKey && (key === "[" || event.code === "BracketLeft"))) how = "leave";
    else if (bare && VISUAL_ANY[key]) how = VISUAL_ANY[key];
    else if (bare && key === "y") how = "copy";
    else if (bare && visual.vim && Object.prototype.hasOwnProperty.call(VISUAL_VIM, key)) how = VISUAL_VIM[key];
    else if (bare && !event.shiftKey && (key === "Enter" || key === "Tab") && annotation.enabled) how = "annotate";
    if (!how) return;
    // The bridge's own press and interaction listeners come after this one: say both before the key stops here.
    framePressed(event); post({ type: "interaction" });
    event.preventDefault(); event.stopImmediatePropagation();
    if (how === "leave") { if (!event.repeat) visualLeaveToCursor(); }
    else if (how === "copy") {
      if (!event.repeat) {
        var cWords = visualWords(), ca = visualIndexOf(cWords, visual.a), cc = visualIndexOf(cWords, visual.c);
        document.execCommand("copy");
        visualLeaveToCursor(ca !== null && cc !== null ? Math.min(ca, cc) : cc);
      }
    }
    else if (how === "annotate") { if (!event.repeat && selectedAnnotation(true, true)) visualEnd(true, true); }
    else visualAct(how);
  }, true);
  // Leaving the body ends visual mode with the words still selected: find, the popover, command search.
  window.addEventListener("blur", function () {
    visual.typingFrom = null; visual.typingField = null;
    if (visual.mode === "visual") visualEnd(true, true);
  });
  document.addEventListener("pointerdown", function (event) {
    if (!event.isTrusted) return;
    visual.typingFrom = null; visual.typingField = null;
    if (visual.mode === "visual") { visualEnd(true, true); visual.kept = null; }
    else if (visual.mode === "cursor") { visualEnd(false, true); }
  }, true);
  document.addEventListener("pointerup", function (event) {
    if (!event.isTrusted) return;
    setTimeout(function () {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && sel.isCollapsed && document.body && document.body.contains(sel.anchorNode)) {
        visual.clicked = { node: sel.anchorNode, offset: sel.anchorOffset };
      }
    });
  }, true);
  var visualStyle = document.createElement("style");
  visualStyle.textContent = "[data-inf-visual-caret]{position:absolute;width:2px;border-radius:1px;background:var(--accent);pointer-events:none;z-index:2147483647}[data-inf-cursor]{position:absolute;background:var(--accent);color:var(--bg-0);border-radius:2px;pointer-events:none;white-space:pre;text-align:center;overflow:hidden;z-index:2147483647}";
  document.head.appendChild(visualStyle);
`;
