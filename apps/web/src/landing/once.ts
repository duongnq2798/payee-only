/**
 * What is drawn once, when somebody comes to it: the points that are counted, and the strokes of the close. It says `no` on what
 * is still further down, and `yes` when that is seen; landing.css has the rest. What nobody marks stands there, drawn: without the
 * script, and where the page was opened.
 */
export function onceSeen(): () => void {
  const eyes = new IntersectionObserver(
    (all) =>
      all.forEach(({ target, isIntersecting }) => {
        if (isIntersecting) eyes.unobserve(target);
        if (!isIntersecting || target.hasAttribute('data-seen')) target.setAttribute('data-seen', isIntersecting ? 'yes' : 'no');
      }),
    // Not at the lower edge of the window already, where nobody looks yet.
    { rootMargin: '0px 0px -20%' },
  );
  document.querySelectorAll('.points, .close-strokes').forEach((e) => eyes.observe(e));
  return () => eyes.disconnect();
}
