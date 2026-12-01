// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeHtmlOutput, sanitizeSvgOutput } from '../utils/sanitize';

describe('DOMPurify Security Sanitization (HTML & Parametric SVG)', () => {
  it('strips classic and unquoted XSS vectors from Jupyter HTML outputs while keeping DataFrame tables', () => {
    const maliciousHtml = `
      <table class="dataframe">
        <thead><tr><th>Item</th><th>Valor</th></tr></thead>
        <tbody><tr><td>Resistencia</td><td>220 Ω</td></tr></tbody>
      </table>
      <img src=x onerror=alert(1)>
      <a href="javascript:alert('xss')">Click</a>
      <script>window.stolen = true;</script>
      <iframe src="https://evil.example"></iframe>
      <style>body { background: url(javascript:alert(1)); }</style>
    `;

    const clean = sanitizeHtmlOutput(maliciousHtml);
    expect(clean).toContain('<table');
    expect(clean).toContain('Resistencia');
    expect(clean).toContain('220 Ω');
    expect(clean).not.toMatch(/onerror/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<style/i);
  });

  it('strips SMIL event handlers, foreignObject, and obfuscated javascript URIs from SVG blocks', () => {
    const maliciousSvg = `
      <svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">
        <rect x="10" y="10" width="80" height="40" fill="#4f6ef7" onload="alert(1)" />
        <text x="20" y="35">V = 220 V</text>
        <animate onbegin="alert(2)" attributeName="x" dur="1s" />
        <a xlink:href="jav&#x09;ascript:alert(3)"><circle cx="50" cy="50" r="10" /></a>
        <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(4)></body></foreignObject>
        <script>alert(5)</script>
      </svg>
    `;

    const clean = sanitizeSvgOutput(maliciousSvg);
    expect(clean).toContain('<svg');
    expect(clean).toContain('<rect');
    expect(clean).toContain('V = 220 V');
    expect(clean).not.toMatch(/onload/i);
    expect(clean).not.toMatch(/onbegin/i);
    expect(clean).not.toMatch(/onerror/i);
    expect(clean).not.toMatch(/foreignObject/i);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/javascript:/i);
  });
});
