// Tell the page that the welcome animation has finished, or that the visitor skipped it.
(() => {
  let sent = false;
  const done = () => {
    if (sent) return;
    sent = true;
    parent.postMessage({type: 'catlas-intro-complete'}, location.origin);
  };
  document.body.addEventListener('animationend', event => { if (event.animationName === 'leave') done(); });
  addEventListener('pointerdown', done);
  addEventListener('keydown', done);
  setTimeout(done, 2600);
})();
