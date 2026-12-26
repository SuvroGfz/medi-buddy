import React from 'react';
import { render } from '@testing-library/react-native';
import { TimelineItem } from '../../src/components/TimelineItem';
import { ScheduleWithDetails } from '../../src/types';

const mockHasTimePassed = jest.fn();

jest.mock('../../src/utils/time', () => ({
  formatTime: (t: string) => t,
  hasTimePassed: (...args: any[]) => mockHasTimePassed(...args),
}));

const sampleItem: ScheduleWithDetails = {
  schedule: {
    id: 'sched-1',
    medicationId: 'med-1',
    timePresetId: null,
    customTime: '09:00',
    notificationId: null,
    daysOfWeek: '1,2,3,4,5,6,7',
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
  medication: {
    id: 'med-1',
    name: 'Metformin',
    dosage: '500mg',
    notes: null,
    profileId: 'p1',
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
  preset: null,
  effectiveTime: '09:00',
};

describe('TimelineItem', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows Take, Snooze, and Skip when dose is upcoming', async () => {
    mockHasTimePassed.mockReturnValue(false);
    const { getByText } = await render(
      <TimelineItem
        item={sampleItem}
        todayLog={null}
        onTake={jest.fn()}
        onSkip={jest.fn()}
        onSnooze={jest.fn()}
      />
    );

    expect(getByText('✓ Take')).toBeTruthy();
    expect(getByText('💤 Snooze')).toBeTruthy();
    expect(getByText('Skip')).toBeTruthy();
  });

  it('hides Snooze and keeps only Take and Skip when time has passed', async () => {
    mockHasTimePassed.mockReturnValue(true);
    const { getByText, queryByText } = await render(
      <TimelineItem
        item={sampleItem}
        todayLog={null}
        onTake={jest.fn()}
        onSkip={jest.fn()}
        onSnooze={jest.fn()}
      />
    );

    expect(getByText('✓ Take')).toBeTruthy();
    expect(getByText('Skip')).toBeTruthy();
    expect(queryByText('💤 Snooze')).toBeNull();
  });

  it('keeps Take and Skip available after snoozing, hiding Snooze once past due', async () => {
    mockHasTimePassed.mockReturnValue(true);
    const { getByText, queryByText } = await render(
      <TimelineItem
        item={sampleItem}
        todayLog={{
          id: 'log-1',
          scheduleId: 'sched-1',
          medicationId: 'med-1',
          scheduledTime: '09:00',
          action: 'snoozed',
          actionAt: '',
          notes: null,
        }}
        onTake={jest.fn()}
        onSkip={jest.fn()}
        onSnooze={jest.fn()}
      />
    );

    expect(getByText('Snoozed')).toBeTruthy();
    expect(getByText('✓ Take')).toBeTruthy();
    expect(getByText('Skip')).toBeTruthy();
    expect(queryByText('💤 Snooze')).toBeNull();
  });

  it('hides action buttons once taken or skipped', async () => {
    mockHasTimePassed.mockReturnValue(false);
    const { getByText, queryByText } = await render(
      <TimelineItem
        item={sampleItem}
        todayLog={{
          id: 'log-2',
          scheduleId: 'sched-1',
          medicationId: 'med-1',
          scheduledTime: '09:00',
          action: 'taken',
          actionAt: '',
          notes: null,
        }}
        onTake={jest.fn()}
        onSkip={jest.fn()}
        onSnooze={jest.fn()}
      />
    );

    expect(getByText('Taken')).toBeTruthy();
    expect(queryByText('✓ Take')).toBeNull();
    expect(queryByText('💤 Snooze')).toBeNull();
    expect(queryByText('Skip')).toBeNull();
  });
});
