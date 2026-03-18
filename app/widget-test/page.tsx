"use client";

import Script from "next/script";

export default function WidgetTestPage() {
  return (
    <div style={{ padding: 40 }}>
      <h1>Widget Testisivu</h1>
      <p>Tämä simuloi asiakkaan verkkosivua.</p>

      <Script
        src="http://localhost:3000/widget.js"
        data-id="c269c44b-cd73-45a9-bc1e-5f5fa4b63f15"
        data-lang="fi"
        strategy="afterInteractive"
      />
    </div>
  );
}
