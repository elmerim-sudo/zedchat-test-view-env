/**
 * ZedChat Widget Loader v3
 * World-class responsive chat widget with premium animations.
 * Bulletproof on every device: iOS Safari, Android Chrome, desktop browsers.
 * CTA buttons render inside the iframe — loader handles sizing + visual polish.
 */
(function () {
  "use strict";
  try {
    var script = document.currentScript;
    if (!script) {
      var candidates = document.querySelectorAll(
        'script[src*="/widget.js"][data-id],script[src*="/widget.js"][data-widget-id]'
      );
      script = candidates.length ? candidates[candidates.length - 1] : null;
    }
    if (!script) return;

    var widgetId =
      script.getAttribute("data-widget-id") || script.getAttribute("data-id");
    if (!widgetId) {
      console.error("[ZedChat] Missing data-id");
      return;
    }

    var baseUrl = new URL(script.src).origin;
    var widgetLang =
      script.dataset.lang || script.getAttribute("data-lang") || "";
    if (widgetLang) script.dataset.lang = widgetLang;

    /* ─── Prevent double-init ─── */
    if (window.__zedchat_loaded) return;
    window.__zedchat_loaded = true;

    fetch(baseUrl + "/api/widget/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({ widget_id: widgetId }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Session " + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.token) throw new Error("Invalid session");

        // #region agent log
        fetch(
          "http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Debug-Session-Id": "e9c56f",
            },
            body: JSON.stringify({
              sessionId: "e9c56f",
              location: "public/widget.js:session",
              message: "host launcher session fields",
              data: {
                hasBrandColor: Boolean(data.brand_color),
                hasLauncherBg: Boolean(data.launcher_background),
                hasLauncherShadow: Boolean(data.launcher_box_shadow),
                hypothesisId: "A",
              },
              timestamp: Date.now(),
              hypothesisId: "A",
            }),
          }
        ).catch(function () {});
        // #endregion

        /* ═══════════════════════════════════════════
           DEVICE DETECTION
           ═══════════════════════════════════════════ */
        var isIOS =
          /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        var isSafari = /^((?!chrome|android).)*safari/i.test(
          navigator.userAgent
        );
        var isIOSSafari = isIOS && isSafari;

        /* ═══════════════════════════════════════════
           IFRAME SETUP
           ═══════════════════════════════════════════ */
        var iframe = document.createElement("iframe");
        iframe.src =
          baseUrl +
          "/embed?token=" +
          encodeURIComponent(data.token) +
          "&widgetId=" +
          encodeURIComponent(widgetId) +
          "&lang=" +
          encodeURIComponent(widgetLang);

        iframe.setAttribute("title", "ZedChat");
        iframe.setAttribute("scrolling", "no");
        iframe.setAttribute("allow", "clipboard-write");
        iframe.setAttribute("role", "dialog");
        iframe.setAttribute("aria-label", "Chat");

        var launcherButton = document.createElement("button");
        launcherButton.type = "button";
        launcherButton.setAttribute("aria-label", "Open chat");
        launcherButton.innerHTML =
          '<svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26" fill="none" xmlns="http://www.w3.org/2000/svg">' +
          '<path d="M12 3C6.477 3 2 6.91 2 11.734c0 2.05.81 3.935 2.165 5.448-.122 1.121-.525 2.46-1.43 3.624a.75.75 0 0 0 .827 1.182c2.058-.536 3.517-1.452 4.434-2.194A11.6 11.6 0 0 0 12 20.47c5.523 0 10-3.91 10-8.735C22 6.91 17.523 3 12 3Z" fill="currentColor"/>' +
          '</svg>';

        /* ─── Base styles ─── */
        var s = iframe.style;
        s.position = "fixed";
        s.border = "0";
        s.margin = "0";
        s.padding = "0";
        s.background = "transparent";
        s.display = "block";
        s.zIndex = "2147483647";
        s.maxWidth = "none";
        s.maxHeight = "none";
        s.overflow = "hidden";
        s.colorScheme = "none";

        /* GPU acceleration helps desktop browsers, but iOS Safari can keep
           a stale fullscreen hitbox on resized iframes if we force a 3D layer. */
        s.transform = isIOS ? "none" : "translateZ(0)";
        s.webkitTransform = isIOS ? "none" : "translateZ(0)";
        s.willChange = isIOS ? "auto" : "width, height, transform, opacity";
        s.backfaceVisibility = isIOS ? "" : "hidden";
        s.webkitBackfaceVisibility = isIOS ? "" : "hidden";

        /* iOS-specific: prevent tap highlight and zoom */
        s.webkitTapHighlightColor = "transparent";

        var launcherStyle = launcherButton.style;
        launcherStyle.position = "fixed";
        launcherStyle.right = "16px";
        launcherStyle.bottom = "16px";
        launcherStyle.width = "60px";
        launcherStyle.height = "60px";
        launcherStyle.margin = "0";
        launcherStyle.padding = "0";
        launcherStyle.border = "0";
        launcherStyle.borderRadius = "50%";
        var defaultLauncherBg =
          "linear-gradient(135deg, rgb(79, 57, 246), rgb(122, 90, 248))";
        var defaultLauncherShadow =
          "0 14px 28px rgba(79,57,246,0.28), 0 8px 20px rgba(0,0,0,.16), inset 0 1px 0 rgba(255,255,255,.28)";
        launcherStyle.background =
          typeof data.launcher_background === "string" && data.launcher_background
            ? data.launcher_background
            : defaultLauncherBg;
        launcherStyle.boxShadow =
          typeof data.launcher_box_shadow === "string" && data.launcher_box_shadow
            ? data.launcher_box_shadow
            : defaultLauncherShadow;
        launcherStyle.display = "none";
        launcherStyle.pointerEvents = "none";
        launcherStyle.cursor = "pointer";
        launcherStyle.zIndex = "2147483647";
        launcherStyle.appearance = "none";
        launcherStyle.webkitAppearance = "none";
        launcherStyle.outline = "none";
        launcherStyle.color = "#ffffff";
        launcherStyle.alignItems = "center";
        launcherStyle.justifyContent = "center";
        launcherStyle.webkitTapHighlightColor = "transparent";
        launcherButton.onclick = function (event) {
          if (event) {
            event.preventDefault();
            event.stopPropagation();
          }
          openFromLauncher();
        };

        /* ─── Premium transitions ─── */
        var EASE_OUT = "cubic-bezier(.22, 1, .36, 1)";
        var EASE_IN = "cubic-bezier(.55, 0, 1, .45)";
        var T_OPEN =
          "width 0.4s " + EASE_OUT + ", " +
          "height 0.4s " + EASE_OUT + ", " +
          "border-radius 0.3s " + EASE_OUT + ", " +
          "box-shadow 0.4s " + EASE_OUT + ", " +
          "opacity 0.25s ease, " +
          "transform 0.4s " + EASE_OUT;
        var T_CLOSE =
          "width 0.3s " + EASE_IN + ", " +
          "height 0.3s " + EASE_IN + ", " +
          "border-radius 0.25s ease, " +
          "box-shadow 0.3s ease, " +
          "opacity 0.2s ease, " +
          "transform 0.3s " + EASE_IN;

        function scaleTransform(scale) {
          return (isIOS ? "" : "translateZ(0) ") + "scale(" + scale + ")";
        }

        document.body.appendChild(iframe);
        document.body.appendChild(launcherButton);

        /* ═══════════════════════════════════════════
           ENTRANCE ANIMATION — premium bubble pop
           ═══════════════════════════════════════════ */
        s.opacity = "0";
        s.transform = scaleTransform(0.5);
        s.webkitTransform = scaleTransform(0.5);
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            s.transition =
              "opacity 0.5s " + EASE_OUT + ", transform 0.5s " + EASE_OUT;
            s.opacity = "1";
            s.transform = scaleTransform(1);
            s.webkitTransform = scaleTransform(1);
            /* After entrance, clear one-time transition */
            setTimeout(function () {
              s.transition = "";
            }, 600);
          });
        });

        /* ═══════════════════════════════════════════
           STATE MANAGEMENT
           ═══════════════════════════════════════════ */
        var currentState = "closed";
        var lastOpenDesktop = {
          width: "400px",
          height: "560px",
          borderRadius: "16px",
        };
        var bodyOverflowBackup = "";
        var bodyPositionBackup = "";
        var bodyTopBackup = "";
        var bodyLeftBackup = "";
        var bodyRightBackup = "";
        var htmlOverflowBackup = "";
        var htmlPositionBackup = "";
        var htmlTopBackup = "";
        var htmlLeftBackup = "";
        var htmlRightBackup = "";
        var bodyScrollLocked = false;
        var scrollYBackup = 0;
        var lastClosedAtMs = 0;
        var lastClosedIntent = "";
        var pendingLauncherOpen = false;
        var launcherOpenTimer = null;
        var launcherOpenRetryTimer = null;
        /* ─── Responsive helpers ─── */
        function isMobile() {
          return window.matchMedia("(max-width: 639px)").matches;
        }

        function getVV() {
          return window.visualViewport || null;
        }

        function vh() {
          var vv = getVV();
          return vv ? Math.round(vv.height) : window.innerHeight;
        }

        function vw() {
          var vv = getVV();
          return vv ? Math.round(vv.width) : window.innerWidth;
        }

        function clampHeight(h) {
          var maxH = vh() - 40;
          var num = parseInt(h, 10);
          if (isNaN(num)) return h;
          return Math.min(num, maxH) + "px";
        }

        function clampWidth(w) {
          var maxW = vw() - 40;
          var num = parseInt(w, 10);
          if (isNaN(num)) return w;
          return Math.min(num, maxW) + "px";
        }

        /* ─── Premium shadows ─── */
        var SHADOW_CLOSED =
          "0 2px 8px rgba(0,0,0,0.08), " +
          "0 8px 24px rgba(0,0,0,0.12), " +
          "0 16px 48px rgba(0,0,0,0.08)";
        var SHADOW_OPEN =
          "0 4px 16px rgba(0,0,0,0.08), " +
          "0 12px 40px rgba(0,0,0,0.12), " +
          "0 32px 80px rgba(0,0,0,0.14)";

        /* ═══════════════════════════════════════════
           MOBILE SCROLL LOCK
           Prevents background page from scrolling
           when chat is open — critical for iOS Safari
           ═══════════════════════════════════════════ */
        function resetScrollLockState() {
          bodyOverflowBackup = "";
          bodyPositionBackup = "";
          bodyTopBackup = "";
          bodyLeftBackup = "";
          bodyRightBackup = "";
          htmlOverflowBackup = "";
          htmlPositionBackup = "";
          htmlTopBackup = "";
          htmlLeftBackup = "";
          htmlRightBackup = "";
          bodyScrollLocked = false;
          scrollYBackup = 0;
        }

        function restoreScrollStyles() {
          document.body.style.overflow = bodyOverflowBackup;
          document.body.style.position = bodyPositionBackup;
          document.body.style.top = bodyTopBackup;
          document.body.style.left = bodyLeftBackup;
          document.body.style.right = bodyRightBackup;
          document.documentElement.style.overflow = htmlOverflowBackup;
          document.documentElement.style.position = htmlPositionBackup;
          document.documentElement.style.top = htmlTopBackup;
          document.documentElement.style.left = htmlLeftBackup;
          document.documentElement.style.right = htmlRightBackup;
        }

        function showLauncher() {
          launcherStyle.display = "flex";
          launcherStyle.pointerEvents = "auto";
        }

        function hideLauncher() {
          launcherStyle.display = "none";
          launcherStyle.pointerEvents = "none";
        }

        function showIframe() {
          s.position = "fixed";
          s.display = "block";
          s.visibility = "visible";
          s.clipPath = "";
          s.webkitClipPath = "";
        }

        function hideIframe() {
          if (isIOSSafari) {
            parkIframe();
            return;
          }
          s.display = "none";
          s.visibility = "hidden";
          s.pointerEvents = "none";
        }

        function parkIframe() {
          s.position = "absolute";
          s.inset = "auto";
          s.top = "-10000px";
          s.left = "-10000px";
          s.right = "auto";
          s.bottom = "auto";
          s.width = "1px";
          s.height = "1px";
          s.borderRadius = "0";
          s.boxShadow = "none";
          s.opacity = "0";
          s.pointerEvents = "none";
          s.visibility = "hidden";
          s.clipPath = "inset(50%)";
          s.webkitClipPath = "inset(50%)";
          s.transform = "none";
          s.webkitTransform = "none";
        }

        function clearLauncherOpenTimer() {
          if (!launcherOpenTimer) return;
          clearTimeout(launcherOpenTimer);
          launcherOpenTimer = null;
        }

        function clearLauncherOpenRetryTimer() {
          if (!launcherOpenRetryTimer) return;
          clearInterval(launcherOpenRetryTimer);
          launcherOpenRetryTimer = null;
        }

        function startLauncherOpenTimer() {
          clearLauncherOpenTimer();
          launcherOpenTimer = setTimeout(function () {
            launcherOpenTimer = null;
            if (!pendingLauncherOpen || currentState !== "closed") return;
            pendingLauncherOpen = false;
            hideIframe();
            showLauncher();
          }, 4000);
        }

        function startLauncherOpenRetryTimer() {
          if (launcherOpenRetryTimer) return;
          launcherOpenRetryTimer = setInterval(function () {
            if (!pendingLauncherOpen || currentState !== "closed") {
              clearLauncherOpenRetryTimer();
              return;
            }
            sendHostCommand("open");
          }, 150);
        }

        function flushPendingLauncherOpen() {
          if (!pendingLauncherOpen || !iframe.contentWindow) return;
          showIframe();
          hideLauncher();
          s.pointerEvents = "auto";
          sendHostCommand("open");
          startLauncherOpenRetryTimer();
        }

        function sendHostCommand(command) {
          if (!iframe.contentWindow) return;
          iframe.contentWindow.postMessage(
            { type: "zedchat-host-command", command: command },
            "*"
          );
        }

        function openFromLauncher() {
          if (currentState === "open") return;
          pendingLauncherOpen = true;
          startLauncherOpenTimer();
          showIframe();
          hideLauncher();
          s.pointerEvents = "auto";
          flushPendingLauncherOpen();
        }

        function lockBodyScroll() {
          /* Fullscreen iframe already traps interaction; mutating the host page's
             scroll state causes more mobile issues than it solves. */
          resetScrollLockState();
        }

        function unlockBodyScroll() {
          if (!bodyScrollLocked) {
            resetScrollLockState();
            return;
          }
          restoreScrollStyles();
          if (isIOS) window.scrollTo(0, scrollYBackup);
          resetScrollLockState();
        }

        /* ═══════════════════════════════════════════
           LAYOUT FUNCTIONS
           ═══════════════════════════════════════════ */

        function applyClosed() {
          currentState = "closed";
          pendingLauncherOpen = false;
          clearLauncherOpenTimer();
          clearLauncherOpenRetryTimer();
          s.transition = T_CLOSE;

          s.inset = "";
          s.top = "";
          s.left = "";
          s.right = "16px";
          s.bottom = "16px";

          s.width = "60px";
          s.height = "60px";
          s.borderRadius = "50%";
          s.boxShadow = SHADOW_CLOSED;
          s.opacity = "1";
          s.transform = scaleTransform(1);
          s.webkitTransform = scaleTransform(1);
          s.pointerEvents = "none";

          if (resizeTimer) {
            cancelAnimationFrame(resizeTimer);
            resizeTimer = null;
          }

          /* Always release body scroll lock when closed. */
          unlockBodyScroll();
          hideIframe();
          showLauncher();
        }

        function applyOpenDesktop() {
          currentState = "open";
          showIframe();
          s.transition = T_OPEN;
          /* Ensure no stale mobile lock remains after viewport/race transitions. */
          unlockBodyScroll();

          s.inset = "";
          s.top = "";
          s.left = "";
          s.right = "20px";
          s.bottom = "20px";

          s.width = clampWidth(lastOpenDesktop.width);
          s.height = clampHeight(lastOpenDesktop.height);
          s.borderRadius = lastOpenDesktop.borderRadius;
          s.boxShadow = SHADOW_OPEN;
          s.opacity = "1";
          s.transform = scaleTransform(1);
          s.webkitTransform = scaleTransform(1);
          s.pointerEvents = "auto";
          hideLauncher();
        }

        function applyOpenMobile() {
          currentState = "open";
          showIframe();
          s.transition = T_OPEN;

          lockBodyScroll();

          var vv = getVV();
          var w = vv ? Math.round(vv.width) : window.innerWidth;
          var h = vv ? Math.round(vv.height) : window.innerHeight;
          var oT = vv ? Math.round(vv.offsetTop) : 0;
          var oL = vv ? Math.round(vv.offsetLeft) : 0;

          s.inset = "auto";
          s.top = oT + "px";
          s.left = oL + "px";
          s.right = "auto";
          s.bottom = "auto";
          s.width = w + "px";
          s.height = h + "px";
          s.borderRadius = "0";
          s.boxShadow = "none";
          s.opacity = "1";
          s.transform = scaleTransform(1);
          s.webkitTransform = scaleTransform(1);
          s.pointerEvents = "auto";
          hideLauncher();
        }

        /* ─── Debounced reapply for resize events ─── */
        var resizeTimer = null;
        function reapplyLayout() {
          if (currentState !== "open") return;
          if (resizeTimer) cancelAnimationFrame(resizeTimer);
          resizeTimer = requestAnimationFrame(function () {
            if (currentState !== "open") {
              resizeTimer = null;
              unlockBodyScroll();
              return;
            }
            if (isMobile()) applyOpenMobile();
            else applyOpenDesktop();
            resizeTimer = null;
          });
        }

        /* ─── Initial state ─── */
        applyClosed();

        /* ═══════════════════════════════════════════
           MESSAGE HANDLER

           The embed sends resize messages for:
           - Widget open/close
           - Chat content height changes
           - CTA button appear/disappear
           - Internal resize events
           ═══════════════════════════════════════════ */
        window.addEventListener("message", function (event) {
          if (!event || !event.data) return;
          if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;

          var msg = event.data;
          if (msg.type !== "resize") return;
          if (msg.state !== "open" && msg.state !== "closed") return;
          var state = msg.state;

          if (msg.intent === "init" && pendingLauncherOpen) {
            flushPendingLauncherOpen();
            return;
          }

          if (state === "closed") {
            lastClosedAtMs = Date.now();
            lastClosedIntent = msg.intent || "";
            applyClosed();
            return;
          }

          if (
            state === "open" &&
            currentState === "closed" &&
            lastClosedIntent !== "init" &&
            Date.now() - lastClosedAtMs < 400
          ) {
            return;
          }

          if (state === "open" && currentState === "closed" && msg.intent !== "toggle") {
            return;
          }

          /* ─── Mobile → fullscreen ─── */
          if (isMobile()) {
            pendingLauncherOpen = false;
            clearLauncherOpenTimer();
            clearLauncherOpenRetryTimer();
            applyOpenMobile();
            return;
          }

          /* ─── Desktop → use dimensions from embed ─── */
          pendingLauncherOpen = false;
          clearLauncherOpenTimer();
          clearLauncherOpenRetryTimer();
          unlockBodyScroll();
          currentState = "open";
          s.transition = T_OPEN;

          s.inset = "";
          s.top = "";
          s.left = "";
          s.right = "20px";
          s.bottom = "20px";

          if (msg.width) lastOpenDesktop.width = msg.width;
          if (msg.height) lastOpenDesktop.height = msg.height;
          if (msg.borderRadius) lastOpenDesktop.borderRadius = msg.borderRadius;

          s.width = clampWidth(lastOpenDesktop.width);
          s.height = clampHeight(lastOpenDesktop.height);
          s.borderRadius = lastOpenDesktop.borderRadius;
          s.boxShadow = SHADOW_OPEN;
          s.opacity = "1";
          s.transform = scaleTransform(1);
          s.webkitTransform = scaleTransform(1);
          s.pointerEvents = "auto";
          hideLauncher();
        });

        /* ═══════════════════════════════════════════
           VIEWPORT & ORIENTATION LISTENERS
           ═══════════════════════════════════════════ */
        window.addEventListener("resize", reapplyLayout);
        window.addEventListener("orientationchange", function () {
          setTimeout(reapplyLayout, 50);
          setTimeout(reapplyLayout, 200);
          setTimeout(reapplyLayout, 500);
        });

        if (window.visualViewport) {
          window.visualViewport.addEventListener("resize", reapplyLayout);
          window.visualViewport.addEventListener("scroll", reapplyLayout);
        }

        /* ─── iOS Safari keyboard workaround ───
           When iOS keyboard opens, visualViewport shrinks but
           window.innerHeight doesn't. We need to keep the iframe
           sized to the visible area, not the full viewport. */
        if (isIOSSafari && window.visualViewport) {
          var lastVVH = window.visualViewport.height;
          window.visualViewport.addEventListener("resize", function () {
            var newH = window.visualViewport.height;
            if (
              currentState === "open" &&
              isMobile() &&
              Math.abs(newH - lastVVH) > 50
            ) {
              /* Keyboard appeared or disappeared — reapply immediately */
              applyOpenMobile();
            }
            lastVVH = newH;
          });
        }

        /* ─── Cleanup on page unload ─── */
        window.addEventListener("beforeunload", function () {
          unlockBodyScroll();
        });
      })
      .catch(function (err) {
        console.error("[ZedChat] Failed:", err);
      });
  } catch (error) {
    console.error("[ZedChat] Error:", error);
  }
})();
