import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import GuidanceCard from '../../src/components/mike/GuidanceCard';
import { dialEmergencyNumber } from '../../src/utils/emergencyDial';
import { EMERGENCY_GUIDANCE } from '../../src/data/emergencyGuidance';

jest.mock('../../src/utils/emergencyDial', () => ({ dialEmergencyNumber: jest.fn() }));

// The first render of a React Native tree is slow on CI.
jest.setTimeout(30000);

describe('GuidanceCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows numbered steps, the Do not list, the draft label and the 112 button', async () => {
    const card = EMERGENCY_GUIDANCE.find((c) => c.topic === 'fire')!;
    await render(<GuidanceCard topic="fire" allowDrafts />);
    expect(screen.getByText(card.title)).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText(card.steps[0])).toBeTruthy();
    expect(screen.getByText('Do not')).toBeTruthy();
    expect(screen.getByText(`\u2022 ${card.avoid[0]}`)).toBeTruthy();
    expect(screen.getByText('Draft, not approved')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Call 112'));
    expect(dialEmergencyNumber).toHaveBeenCalledWith('112', 'Emergency services');
  });

  it('shows the fallback when no approved card exists', async () => {
    await render(<GuidanceCard topic="robbery" allowDrafts={false} />);
    expect(screen.getByText('Call 112. If you can, swipe SOS to alert your contacts.')).toBeTruthy();
    expect(screen.queryByText('Draft, not approved')).toBeNull();
    expect(screen.queryByText('Do not')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Call 112'));
    expect(dialEmergencyNumber).toHaveBeenCalledWith('112', 'Emergency services');
  });
});
