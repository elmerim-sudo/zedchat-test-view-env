(function () {
  try {
    var script = document.currentScript;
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
    if (widgetLang) {
      script.dataset.lang = widgetLang;
    }

    fetch(baseUrl + "/api/widget/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({ widget_id: widgetId }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Session request failed");
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.token) throw new Error("Invalid session response");

        var iframe = document.createElement("iframe");
        iframe.src =
          baseUrl +
          "/embed?token=" +
          encodeURIComponent(data.token) +
          "&widgetId=" +
          encodeURIComponent(widgetId) +
          "&lang=" +
          encodeURIComponent(widgetLang);
        iframe.setAttribute("title", "ZedChat Support");
        iframe.setAttribute("scrolling", "no");

        // Base reset
        iframe.style.position = "fixed";
        iframe.style.border = "0";
        iframe.style.margin = "0";
        iframe.style.padding = "0";
        iframe.style.background = "transparent";
        iframe.style.display = "block";
        iframe.style.zIndex = "2147483647";
        iframe.style.maxWidth = "none";
        iframe.style.maxHeight = "none";
        iframe.style.overflow = "hidden";
        iframe.style.transition = "all 0.25s ease";
        iframe.style.transform = "translateZ(0)"; // iOS repaint stability
        iframe.style.webkitTransform = "translateZ(0)";

        document.body.appendChild(iframe);

        var currentState = "closed";

        function isMobileHost() {
          return window.matchMedia("(max-width: 639px)").matches;
        }

        function getVV() {
          return window.visualViewport || null;
        }

        function applyClosed() {
          currentState = "closed";

          iframe.style.inset = "";
          iframe.style.top = "";
          iframe.style.left = "";
          iframe.style.right = "16px";
          iframe.style.bottom = "16px";

          iframe.style.width = "60px";
          iframe.style.height = "60px";
          iframe.style.borderRadius = "30px";
          iframe.style.boxShadow = "0 24px 70px rgba(0,0,0,0.22)";
        }

        function applyOpenDesktop() {
          currentState = "open";

          iframe.style.inset = "";
          iframe.style.top = "";
          iframe.style.left = "";
          iframe.style.right = "20px";
          iframe.style.bottom = "20px";

          iframe.style.width = "380px";
          iframe.style.height = "520px";
          iframe.style.borderRadius = "12px";
          iframe.style.boxShadow = "0 24px 70px rgba(0,0,0,0.22)";
        }

        function applyOpenMobileFullscreen() {
          currentState = "open";

          var vv = getVV();

          // Käytetään visualViewportia jos saatavilla (iPhone keyboard)
          var width = vv ? Math.round(vv.width) : window.innerWidth;
          var height = vv ? Math.round(vv.height) : window.innerHeight;
          var offsetTop = vv ? Math.round(vv.offsetTop) : 0;
          var offsetLeft = vv ? Math.round(vv.offsetLeft) : 0;

          iframe.style.inset = "auto";
          iframe.style.top = offsetTop + "px";
          iframe.style.left = offsetLeft + "px";
          iframe.style.right = "auto";
          iframe.style.bottom = "auto";

          // Tärkeää: EI 100vw iPhonella -> käytä px visualViewportista
          iframe.style.width = width + "px";
          iframe.style.height = height + "px";

          iframe.style.borderRadius = "0";
          iframe.style.boxShadow = "none";
        }

        function reapplyLayout() {
          if (currentState !== "open") return;
          if (isMobileHost()) applyOpenMobileFullscreen();
          else applyOpenDesktop();
        }

        // Initial state
        applyClosed();

        // Kuuntele iframe -> host resize viestit
        window.addEventListener("message", function (event) {
          var msg = event.data;
          if (!msg || msg.type !== "resize") return;

          var state =
            msg.state === "open" || msg.state === "closed"
              ? msg.state
              : msg.width === "60px" && msg.height === "60px"
              ? "closed"
              : "open";

          if (state === "closed") {
            applyClosed();
            return;
          }

          if (isMobileHost()) applyOpenMobileFullscreen();
          else applyOpenDesktop();
        });

        // Reagoi viewport-muutoksiin (keyboard / rotate)
        window.addEventListener("resize", reapplyLayout);
        window.addEventListener("orientationchange", function () {
          setTimeout(reapplyLayout, 50);
          setTimeout(reapplyLayout, 250);
        });

        if (window.visualViewport) {
          window.visualViewport.addEventListener("resize", reapplyLayout);
          window.visualViewport.addEventListener("scroll", reapplyLayout);
        }
      })
      .catch(function (err) {
        console.error("[ZedChat] Failed to load widget:", err);
      });
  } catch (error) {
    console.error("[ZedChat] Widget error:", error);
  }
})();