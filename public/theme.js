// Apply the saved theme before first paint so dark mode doesn't flash light.
// A file of its own: the site's security policy doesn't allow scripts inside the page.
try { if (localStorage.getItem("pw_theme") === "dark") document.documentElement.setAttribute("data-theme", "dark"); } catch (e) { /* storage blocked */ }
