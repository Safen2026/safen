import { WIDGET_COLORS, WIDGET_LINKS, WIDGET_NAMES } from '../../src/widgets/constants';

describe('SAFEN widget configuration', () => {
  it('defines distinct Android widget names matching app.json plugins', () => {
    expect(WIDGET_NAMES.smallSos).toBe('SafenSosSmall');
    expect(WIDGET_NAMES.mediumStatus).toBe('SafenStatusMedium');
  });

  it('uses only valid safen:// deep-link routes', () => {
    for (const uri of Object.values(WIDGET_LINKS)) {
      expect(uri.startsWith('safen://')).toBe(true);
    }
  });

  it('exposes the SAFEN forest and SOS red brand palette', () => {
    expect(WIDGET_COLORS.sosRed).toBe('#E02B2B');
    expect(WIDGET_COLORS.mint).toBe('#D1EFE0');
  });
});
