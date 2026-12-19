/* Button of the ponoor.com header, narrower than 1220px: it opens and closes Material's drawer (the left column, with the menu of
   ponoor.com at its end). The drawer is Material's checkbox #__drawer; clicking it lets Material and its CSS do the rest (the
   overlay closes it too). This keeps aria-expanded in step with the checkbox and closes the drawer with Esc (the focus goes back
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

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !drawer.checked) return;
    if (search && search.checked) return;   /* Esc closes the search first (Material) */
    drawer.click();
    button.focus();
  });
  sync();
})();
