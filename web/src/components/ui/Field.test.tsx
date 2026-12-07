import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Checkbox, RadioGroup, Range } from './Field';

describe('Checkbox', () => {
  it('is named by its label and reports changes', async () => {
    const seen: boolean[] = [];
    function Host() {
      const [v, setV] = useState(false);
      return (
        <Checkbox
          label="I agree"
          checked={v}
          onChange={(n) => {
            seen.push(n);
            setV(n);
          }}
        />
      );
    }
    render(<Host />);
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByText('I agree'));
    expect(box).toBeChecked();
    expect(seen).toEqual([true]);
  });

  it('describes itself by the error, announced and marked invalid', () => {
    render(<Checkbox label="I agree" checked={false} onChange={() => undefined} error="Tick to continue" />);
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    expect(box).toBeInvalid();
    expect(box).toHaveAccessibleDescription('Tick to continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Tick to continue');
  });

  it('uses unique ids for two instances', () => {
    render(
      <>
        <Checkbox label="A" checked={false} onChange={() => undefined} hint="hint a" />
        <Checkbox label="B" checked={false} onChange={() => undefined} />
      </>,
    );
    expect(screen.getByRole('checkbox', { name: 'A' }).id).not.toBe(
      screen.getByRole('checkbox', { name: 'B' }).id,
    );
    expect(screen.getByRole('checkbox', { name: 'A' })).toHaveAccessibleDescription('hint a');
  });
});

describe('RadioGroup', () => {
  const options = [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
  ];

  it('is a group named by its legend with labelled radios', async () => {
    const picked: string[] = [];
    render(
      <RadioGroup
        legend="Dizzy?"
        name="dizzy"
        options={options}
        value="no"
        onChange={(v) => picked.push(v)}
      />,
    );
    const group = screen.getByRole('group', { name: 'Dizzy?' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'No' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    expect(picked).toEqual(['yes']);
  });

  it('links the error to the group; announces it unless told not to', () => {
    const { rerender } = render(
      <RadioGroup
        legend="Q"
        name="q"
        options={options}
        value={undefined}
        onChange={() => undefined}
        error="Pick one"
      />,
    );
    expect(screen.getByRole('group', { name: 'Q' })).toHaveAccessibleDescription('Pick one');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick one');
    rerender(
      <RadioGroup
        legend="Q"
        name="q"
        options={options}
        value={undefined}
        onChange={() => undefined}
        error="Pick one"
        announceError={false}
      />,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Q' })).toHaveAccessibleDescription('Pick one');
  });
});

describe('Range', () => {
  it('has a label, a value text and reports numbers', () => {
    const seen: number[] = [];
    render(
      <Range
        label="Volume"
        value={0.5}
        min={0}
        max={1}
        step={0.05}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={(n) => seen.push(n)}
        error="Too loud"
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Volume' });
    expect(slider).toHaveAttribute('aria-valuetext', '50%');
    expect(slider).toHaveAccessibleDescription('Too loud');
    expect(screen.getByText('50%')).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: '0.55' } });
    expect(seen).toEqual([0.55]);
  });
});
