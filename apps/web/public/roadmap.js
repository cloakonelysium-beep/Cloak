/* /roadmap: the light that runs down the line as you scroll, the glint it throws on each card, and the ribbed glass that
   opens when a card is reached. At the end the light lands and shows the last line. Without this file (or with reduced
   motion) the page is complete and simply still. */
(() => {
  // Back goes where the visitor came from on this site, else home, as on the token page
  document.querySelector(".back")?.addEventListener("click", (e) => {
    if (history.length > 1 && document.referrer.startsWith(location.origin)) { e.preventDefault(); history.back(); }
  });

  const line = document.querySelector(".line"), end = document.querySelector(".end"), stops = [...document.querySelectorAll(".stop")];
  if (!line || matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
  document.documentElement.classList.add("js");

  const seen = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
  }), { rootMargin: "0px 0px -22% 0px", threshold: 0.15 });
  stops.forEach((s) => seen.observe(s));

  let queued = false;
  const draw = () => {
    queued = false;
    const at = innerHeight * 0.56, box = line.getBoundingClientRect();
    line.style.setProperty("--at", `${Math.max(0, Math.min(box.height, at - box.top))}px`);
    // the light has run out of line (or the page has run out of scroll): it lands, and the last line shows
    const landed = at >= box.bottom || scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    line.classList.toggle("hit", landed);
    if (landed) end?.classList.add("lit");
    for (const s of stops) {
      const card = s.querySelector(".card"), r = card.getBoundingClientRect();
      if (r.bottom < -200 || r.top > innerHeight + 200) continue;
      card.style.setProperty("--gy", `${Math.max(-60, Math.min(r.height + 60, at - r.top))}px`);
    }
  };
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask);
  draw();
})();
