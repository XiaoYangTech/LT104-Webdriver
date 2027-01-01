/* Left navigation drawer, view switching and responsive drawer behavior. */
(function () {
  "use strict";

  const frame = document.getElementById("appFrame");
  const drawer = document.getElementById("appDrawer");
  const scrim = document.getElementById("drawerScrim");
  const toggle = document.getElementById("drawerToggle");
  const title = document.getElementById("pageTitle");
  const subtitle = document.getElementById("pageSubtitle");
  const META = {
    light: { title: "灯光模式", subtitle: "固件内置灯效 · 实时预演与写入" },
    config: { title: "配置与备份", subtitle: "本地方案与 JSON 备份" },
    audio: { title: "音乐律动", subtitle: "实时音频幅度驱动键盘灯效" },
    macros: { title: "宏与改键", subtitle: "最多 12 个动作槽 · 内置快捷 · 单键重映射" },
  };
  let activeView = "light";
  let activeP2Tab = "audio";

  function setHeader(key) {
    const meta = META[key] || META.light;
    if (title) title.textContent = meta.title;
    if (subtitle) subtitle.textContent = meta.subtitle;
    document.title = `${meta.title} · LT104 驱动中心`;
  }

  function showView(view, headerKey) {
    if (!["light", "phase2", "config"].includes(view)) return;
    activeView = view;
    frame.dataset.activeView = view;
    document.querySelectorAll("[data-view-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.viewPanel !== view;
    });
    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      if (btn.dataset.view === view) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (view === "light") setHeader("light");
    else if (view === "config") setHeader("config");
    else setHeader(headerKey || activeP2Tab || "audio");
  }

  function setDrawer(open) {
    if (!drawer || !toggle || !scrim) return;
    drawer.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "关闭导航" : "打开导航");
    scrim.hidden = !open;
  }

  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      showView(btn.dataset.view);
      setDrawer(false);
    });
  });

  document.querySelectorAll("[data-view-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      showView(btn.dataset.viewJump);
      setDrawer(false);
    });
  });

  document.querySelectorAll(".p2-tab").forEach((btn) => {
    btn.addEventListener("click", () => setDrawer(false));
  });

  window.addEventListener("lt104:phase2-tab", (event) => {
    const tab = event && event.detail && event.detail.tab;
    if (!tab || !META[tab]) return;
    activeP2Tab = tab;
    showView("phase2", tab);
  });

  if (toggle) toggle.addEventListener("click", () => setDrawer(!drawer.classList.contains("is-open")));
  if (scrim) scrim.addEventListener("click", () => setDrawer(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && drawer.classList.contains("is-open")) setDrawer(false);
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 1024) setDrawer(false);
  });

  showView("light");
  window.lt104Shell = { showView, get activeView() { return activeView; } };
})();
