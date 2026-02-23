(function () {
  try {
    var script = document.currentScript;
    if (!script) return;

    var widgetId = script.getAttribute("data-id");
    if (!widgetId) {
      console.error("[ZedChat] Missing data-id");
      return;
    }

    var baseUrl = new URL(script.src).origin;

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
        iframe.src = baseUrl + "/embed?token=" + encodeURIComponent(data.token);
        iframe.setAttribute("title", "ZedChat Support");

        // BASE (tärkeä: ettei mikään host CSS rajoita)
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
        iframe.style.transition = "all 0.3s ease";

        document.body.appendChild(iframe);

        var isMobileHost = function () {
          return window.matchMedia("(max-width: 639px)").matches;
        };

        var applyClosed = function () {
          iframe.style.inset = "";
          iframe.style.top = "";
          iframe.style.left = "";
          iframe.style.right = "20px";
          iframe.style.bottom = "20px";

          iframe.style.width = "60px";
          iframe.style.height = "60px";
          iframe.style.borderRadius = "30px";
          iframe.style.boxShadow = "0 24px 70px rgba(0,0,0,0.22)";
        };

        var applyOpenDesktop = function () {
          iframe.style.inset = "";
          iframe.style.top = "";
          iframe.style.left = "";
          iframe.style.right = "20px";
          iframe.style.bottom = "20px";

          iframe.style.width = "380px";
          iframe.style.height = "520px";
          iframe.style.borderRadius = "12px";
          iframe.style.boxShadow = "0 24px 70px rgba(0,0,0,0.22)";
        };

        var applyOpenMobileFullscreen = function () {
          iframe.style.right = "";
          iframe.style.bottom = "";
          iframe.style.top = "0";
          iframe.style.left = "0";
          iframe.style.inset = "0";

          iframe.style.width = "100vw";
          iframe.style.height = "100vh";
          iframe.style.height = "100dvh";
          iframe.style.borderRadius = "0px";
          iframe.style.boxShadow = "none";
        };

        // initial
        applyClosed();

        window.addEventListener("message", function (event) {
          var msg = event.data;
          if (!msg || msg.type !== "resize") return;

          // 🔥 TÄRKEIN KOHTA:
          // ÄLÄ aseta width/height msg:stä open-tilassa.
          // Päätä OPEN/CLOSED ja overridea host viewportin mukaan.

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

          // OPEN:
          if (isMobileHost()) applyOpenMobileFullscreen();
          else applyOpenDesktop();
        });
      })
      .catch(function (err) {
        console.error("[ZedChat] Failed to load widget:", err);
      });
  } catch (error) {
    console.error("[ZedChat] Widget error:", error);
  }
})();