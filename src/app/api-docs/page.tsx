'use client';

import { useEffect } from 'react';
import Link from 'next/link';

declare global {
  interface Window {
    SwaggerUIBundle?: (config: Record<string, unknown>) => void;
  }
}

export default function ApiDocsPage() {
  useEffect(() => {
    const cssId = 'swagger-ui-css';
    if (!document.getElementById(cssId)) {
      const link = document.createElement('link');
      link.id = cssId;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/swagger-ui-dist@5/swagger-ui.css';
      document.head.appendChild(link);
    }

    const mount = () => {
      if (typeof window.SwaggerUIBundle === 'function') {
        window.SwaggerUIBundle({
          url: '/api/openapi.json',
          dom_id: '#swagger-ui',
          deepLinking: true,
          docExpansion: 'list',
          defaultModelsExpandDepth: 1,
        });
      }
    };

    if (typeof window.SwaggerUIBundle === 'function') {
      mount();
      return;
    }

    const scriptId = 'swagger-ui-bundle-js';
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js';
      script.async = true;
      script.onload = mount;
      document.body.appendChild(script);
    } else {
      script.addEventListener('load', mount);
      return () => script?.removeEventListener('load', mount);
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#FBF9FF] text-[#2B2740]">
      <header className="h-14 bg-white border-b border-[#E6DFF3] px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-base font-bold text-[#2B2740] hover:text-[#7052B8] transition-colors">
            ProofUI
          </Link>
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#F0EAFF] text-[#5F43A3] font-semibold">
            API Docs (Swagger)
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <a
            href="/api/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="text-[#5F43A3] hover:underline font-mono"
          >
            /api/openapi.json
          </a>
          <Link
            href="/"
            className="px-3 py-1.5 rounded-xl bg-[#7052B8] text-white font-semibold hover:bg-[#5F43A3] transition-colors"
          >
            Back to ProofUI
          </Link>
        </div>
      </header>
      <main className="max-w-6xl mx-auto p-6">
        <div id="swagger-ui" className="rounded-2xl bg-white border border-[#E6DFF3] p-4 shadow-sm" />
      </main>
    </div>
  );
}
