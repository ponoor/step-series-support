/* Button of the ponoor.com header, narrower than 1220px: it opens and closes Material's drawer (the left column, with the menu of
   ponoor.com at its end). The drawer is Material's checkbox #__drawer; clicking it lets Material and its CSS do the rest (the
   overlay closes it too). This keeps aria-expanded in step with the checkbox (also when
   Material changes it from its JavaScript) and closes the drawer with Esc (the focus goes back
   to the button). Plain JavaScript. */
(function () {
  var button = document.querySelector(".ponoor-header .js-drawer-trigger");
  var drawer = document.getElementById("__drawer");
  var search = document.getElementById("__search");
  if (!button || !drawer) return;

  function sync() {
    button.setAttribute("aria-expanded", drawer.checked ? "true" : "false");
  }

  button.addEventListener("click", function () {
    drawer.click();
  });
  drawer.addEventListener("change", sync);
  /* Material also sets the checkbox from its JavaScript, which fires no change event: it closes the drawer 125ms after the
     address or its # changes (a link in the drawer to a heading of the same page, for one). The setter of "checked" on this
     checkbox is wrapped so that every change is followed, without polling. pageshow: the page shown again from the
     back-forward cache. */
  var checked = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked");
  if (checked && checked.get && checked.set) {
    Object.defineProperty(drawer, "checked", {
      configurable: true,
      get: function () { return checked.get.call(this); },
      set: function (value) { checked.set.call(this, value); sync(); }
    });
  }
  window.addEventListener("pageshow", sync);

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !drawer.checked) return;
    if (search && search.checked) return;   /* Esc closes the search first (Material) */
    drawer.click();
    button.focus();
  });
  sync();
})();
