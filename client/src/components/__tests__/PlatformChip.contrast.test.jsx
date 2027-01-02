// specs/design-system/ds-components.md §3.1 rule 4 — a badge reads on its own colour: ink on a light one, white on a dark one.
import React from 'react';
import { render } from '@testing-library/react';
import PlatformChip from '../PlatformChip';

const textColor = (platform) => {
  const { container, unmount } = render(<PlatformChip platform={platform} />);
  const { color } = window.getComputedStyle(container.querySelector('.MuiChip-root'));
  unmount();
  return color;
};

test('ink on the light platforms, white on the dark ones and on an unknown one', () => {
  expect(['GitesDeFrance', 'Gîtes de France', 'greengo', 'abritel', 'pitchup'].map(textColor)).toEqual(Array(5).fill('rgb(39, 37, 31)'));
  expect(['airbnb', 'Booking', 'direct', 'Inconnue'].map(textColor)).toEqual(Array(4).fill('rgb(255, 255, 255)'));
});
