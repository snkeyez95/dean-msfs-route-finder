'use strict';
// Community-folder links (junctions) — one place for create / remove, shared by scenery, aircraft and
// utility activation in main.js.
//
// Why this exists (v6.43.0 audit): every caller used fs.existsSync(dest) to ask "is there a link?".
// existsSync FOLLOWS the link, so a BROKEN junction (its target folder renamed, moved or deleted while
// the add-on was switched on) reads as "nothing there". The result: switching off never removed it, and
// switching on failed with EEXIST, so the add-on could neither be cleared nor re-linked from ABRP.
// lstat looks at the link itself, so a broken one is now seen, removed, and replaced.
const fs = require('fs');

function _lstat(p){ try { return fs.lstatSync(p); } catch (_) { return null; } }

// 'none' | 'link' (a working junction) | 'broken' (a junction whose target is gone) | 'real' (a real
// folder or file — never ours to touch)
function linkState(dest){
  const st = _lstat(dest);
  if (!st) return 'none';
  if (st.isSymbolicLink()) return fs.existsSync(dest) ? 'link' : 'broken';
  return 'real';
}

// Create dest → src. Returns 'created' | 'replaced-broken' | 'exists' (a working link is already there)
// | 'real' (a real folder sits at dest — left alone). Throws on an OS error (caller records it).
function ensureLink(src, dest){
  const s = linkState(dest);
  if (s === 'link') return 'exists';
  if (s === 'real') return 'real';
  if (s === 'broken') fs.unlinkSync(dest);
  fs.symlinkSync(src, dest, 'junction');
  return s === 'broken' ? 'replaced-broken' : 'created';
}

// Remove dest if it is a link (working OR broken). Returns 'removed' | 'absent' | 'real' (a real
// folder — refused). Throws on an OS error.
function removeLink(dest){
  const s = linkState(dest);
  if (s === 'none') return 'absent';
  if (s === 'real') return 'real';
  fs.unlinkSync(dest);
  return 'removed';
}

module.exports = { linkState, ensureLink, removeLink };
