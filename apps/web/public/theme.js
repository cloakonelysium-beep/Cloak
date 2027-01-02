// On a first visit the new app design starts dark (src/features.ts, newApp: mainnet keeps "auto" until it opens there).
// Sets the theme before first paint (kept as a file so the CSP needs no inline scripts).
try {
  var t = localStorage.getItem("cloak.theme") || (/^(www\.)?oncloak\.xyz$/.test(location.hostname) ? "auto" : "dark");
  var d = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = d ? "dark" : "light";
} catch (e) { document.documentElement.dataset.theme = "light"; }
