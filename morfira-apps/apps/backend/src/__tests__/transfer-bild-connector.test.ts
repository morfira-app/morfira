import { describe, it, expect } from 'vitest';
import {
  configImageConnectorToName,
  configImageConnectorToId,
} from '../services/app-transfer.js';

/**
 * ADR 0129, finding L13. An element's data source has always travelled via natural names, the
 * **config** not — and the image element (ADR 0118) carries its connector exactly there. After
 * restoring an app version on 2026-09-03, the TMDb card pointed correctly at the new
 * connector, the poster still at the old one, which no longer existed: the image silently
 * stopped loading.
 */
describe('Der Bild-Connector überlebt Export und Import', () => {
  const idToName = (id: number) => (id === 74 ? 'TMDb Bilder' : undefined);
  const nameToId = (n: string) => (n === 'TMDb Bilder' ? 82 : undefined);

  it('ersetzt die Kennung beim Export durch den Namen', () => {
    expect(
      configImageConnectorToName({ imageConnectorId: 74, src: '${x}', fit: 'contain' }, idToName)
    ).toEqual({ _imageConnectorName: 'TMDb Bilder', src: '${x}', fit: 'contain' });
  });

  it('setzt beim Import die frische Kennung — der Fall vom 2026-09-03', () => {
    expect(
      configImageConnectorToId({ _imageConnectorName: 'TMDb Bilder', src: '${x}' }, nameToId)
    ).toEqual({ imageConnectorId: 82, src: '${x}' });
  });

  it('lässt Configs ohne Bild-Connector unberührt', () => {
    const c = { src: 'https://eigenes.bild/x.png', fit: 'cover' };
    expect(configImageConnectorToName(c, idToName)).toEqual(c);
    expect(configImageConnectorToId(c, nameToId)).toEqual(c);
  });

  it('lässt das Feld weg, wenn der Connector im Ziel fehlt', () => {
    // An image without a connector shows nothing — better than one that points to a foreign identifier
    // and fetches the bytes of another service.
    expect(configImageConnectorToId({ _imageConnectorName: 'Gibt es nicht' }, nameToId)).toEqual({});
  });

  it('lässt den Namen weg, wenn die Kennung beim Export unbekannt ist', () => {
    expect(configImageConnectorToName({ imageConnectorId: 999 }, idToName)).toEqual({});
  });

  it('überlebt den Rundweg Export → Import', () => {
    const original = { imageConnectorId: 74, src: '${page.elements.tmdb.value.poster_path}' };
    const unterwegs = configImageConnectorToName(original, idToName);
    expect(unterwegs).not.toHaveProperty('imageConnectorId');
    expect(configImageConnectorToId(unterwegs, nameToId)).toEqual({
      imageConnectorId: 82,
      src: '${page.elements.tmdb.value.poster_path}',
    });
  });
});
