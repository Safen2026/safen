/**
 * The idle Safe Check-In card on Home. Mike's round button floats over the right end of the
 * card when Home opens, so Start must sit on the left and the whole card must open Check-In.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeCheckInCard } from '../../src/components/SafeCheckInCard';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));

it('Start comes before the text, clear of Mike\'s button', async () => {
  await render(<SafeCheckInCard onStart={jest.fn()} />);
  const tree = JSON.stringify(screen.toJSON());
  expect(tree.indexOf('"Start"')).toBeGreaterThan(-1);
  expect(tree.indexOf('"Start"')).toBeLessThan(tree.indexOf('"Safe Check-In"'));
});

it('opens Check-In once from Start, or from anywhere else on the card', async () => {
  const onStart = jest.fn();
  await render(<SafeCheckInCard onStart={onStart} />);
  await fireEvent.press(screen.getByLabelText('Start safe check-in'));
  expect(onStart).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Safe Check-In'));
  expect(onStart).toHaveBeenCalledTimes(2);
});
