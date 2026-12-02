const shell = document.querySelector("[data-bank-shell]");

if (shell) {
  const menuButton = shell.querySelector("[data-bank-menu]");
  const nav = shell.querySelector("#bank-primary");

  function setExpanded(expanded) {
    menuButton.setAttribute("aria-expanded", String(expanded));
    nav.classList.toggle("bank-collapsed", !expanded);
  }

  if (menuButton && nav) {
    setExpanded(false);
    menuButton.hidden = false;
    menuButton.addEventListener("click", () => {
      setExpanded(menuButton.getAttribute("aria-expanded") === "false");
    });
  }

  const nativeMenu = document.querySelector("#accordionSidebar");
  const account = shell.querySelector("[data-bank-account]");
  if (nativeMenu && account) {
    account.querySelector("[data-bank-native-menu]").append(nativeMenu);
    account.hidden = false;
    account.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && account.open) {
        account.open = false;
        account.querySelector("summary").focus();
      }
    });
  }
}
