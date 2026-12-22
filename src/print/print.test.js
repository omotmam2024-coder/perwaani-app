import { buildPrintDocument, PRINT_STYLES } from './print';

test('buildPrintDocument wraps html with the print styles', () => {
  const d = buildPrintDocument('<p>hi</p>');
  expect(d).toContain(`<style>${PRINT_STYLES}</style>`);
  expect(d).toContain('<body><p>hi</p></body>');
  expect(d.match(/<style>/g)).toHaveLength(1);
});

test('extra styles come after the print styles', () => {
  const d = buildPrintDocument('x', '.a{b:c}');
  expect(d.indexOf('.a{b:c}')).toBeGreaterThan(d.indexOf(PRINT_STYLES));
  expect(d).toContain('<style>.a{b:c}</style>');
});
