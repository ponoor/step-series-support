/* Menu button of the header of ponoor.com on a phone (narrower than 768px). Plain JavaScript; touches only what is inside
   .ponoor-header. The button toggles .is-open on .nav (the CSS shows the menu over the screen), keeps aria-expanded in step,
   and Esc closes the menu and puts the focus back on the button. A wider window closes it. */
(function () {
  var root = document.querySelector(".ponoor-header");
  if (!root) return;
  var nav = root.querySelector(".nav");
  var button = root.querySelector(".js-nav-trigger");
  if (!nav || !button) return;

  function setOpen(open) {
    nav.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  button.addEventListener("click", function () {
    setOpen(!nav.classList.contains("is-open"));
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && nav.classList.contains("is-open")) {
      setOpen(false);
      button.focus();
    }
  });

  if (window.matchMedia) {
    var wide = window.matchMedia("(min-width: 48em)");
    var onChange = function (event) {
      if (event.matches) setOpen(false);
    };
    if (wide.addEventListener) wide.addEventListener("change", onChange);
    else if (wide.addListener) wide.addListener(onChange);
  }
})();
