// Run after print media/fonts are ready, at the exact Letter content width.
// Measuring rendered heights (not item counts) lets short sections stay intact
// while oversized descriptions and terms retain normal document flow.
export const preparePdfLayout = `(() => {
  const pageHeight = 10.25 * 96;
  const limit = pageHeight - 24;
  const height = el => el.getBoundingClientRect().height;
  document.querySelectorAll('.pricing-group').forEach(group => {
    if (height(group) <= limit) group.classList.add('keep-together');
  });
  const closing = document.querySelector('.terms-signatures');
  if (!closing) return;
  if (height(closing) <= limit) {
    closing.classList.add('keep-together');
    return;
  }
  const list = closing.querySelector('ul.terms');
  const sig = closing.querySelector('.sig');
  const last = list.lastElementChild;
  if (!last || !sig) return;
  const tail = document.createElement('div');
  tail.className = 'terms-tail';
  const tailList = document.createElement('ul');
  tailList.className = 'terms';
  tail.append(tailList);
  closing.append(tail);
  tail.append(sig);
  tailList.append(last);
  // One unusually long authored bullet must be allowed to flow. Split only its
  // DOM text at existing whitespace; no wording is changed or dropped.
  if (height(tail) > limit) {
    const text = last.textContent;
    let split = Math.max(0, text.length - 600);
    while (split > 0 && !/\\s/.test(text[split - 1])) split--;
    if (split > 0) {
      const prefix = last.cloneNode(false);
      prefix.textContent = text.slice(0, split);
      list.append(prefix);
      last.textContent = text.slice(split);
      last.style.listStyle = 'none';
    }
  } else {
    // Retain up to two meaningful final bullets with both signing areas.
    const preceding = list.lastElementChild;
    if (preceding) {
      tailList.prepend(preceding);
      if (height(tail) > limit) list.append(preceding);
    }
  }
  if (!list.children.length) {
    tail.prepend(closing.querySelector('.title'));
    list.remove();
  }
  if (height(tail) <= limit) tail.classList.add('keep-together');
})()`;
