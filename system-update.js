(function () {
  const button = document.getElementById("system-update-screen");
  if (!button) return;
  button.addEventListener("click", () => window.location.reload());
})();
