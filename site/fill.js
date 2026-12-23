// Runs on the page of a company with gaps: asks for the missing figures and draws the answer again.
import { companyBody, filled, ask } from "./company.js";

const main = document.querySelector("main"), line = document.createElement("p");
line.className = "getting";
line.setAttribute("role", "status");
line.textContent = "Getting the missing figures from Screener.in…";
main.querySelector(".facts").after(line);

const [d, s] = await Promise.all([fetch("data.json").then((r) => r.json()).catch(() => null), ask(decodeURIComponent(location.pathname.split("/").filter(Boolean).at(-1)))]);
const full = d && filled(d, s);
if (full) {
  const open = document.querySelector('.routes [aria-selected="true"]')?.id, y = scrollY;
  main.innerHTML = companyBody(full);
  if (open) document.getElementById(open).click();
  document.dispatchEvent(new Event("drawn"));
  scrollTo(0, y);
} else if (!s) line.textContent = "The missing figures could not be fetched now. Please try again later, or look the company up on Screener with the link below.";
else line.textContent = "Screener.in has no usable figure for the gaps either.";
