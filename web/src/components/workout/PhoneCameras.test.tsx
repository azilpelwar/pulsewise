// @covers Workout, camera-link
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PhoneCameras, frontChecksText, phoneStatusText } from './PhoneCameras';

const URL = 'https://app.example/camera#tok';
type Props = Parameters<typeof PhoneCameras>[0];
const setup = (over: Partial<Props> = {}) => {
  const props: Props = {
    status: 'on',
    url: URL,
    phones: [],
    error: null,
    views: [],
    frontChecks: 'your knees',
    onOpen: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  };
  render(<PhoneCameras {...props} />);
  return props;
};
const phone = (slot: 1 | 2, online = true) => ({ slot, online });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
});

describe('PhoneCameras', () => {
  it('shows the code only when asked, and asks for a link then', async () => {
    const p = setup();
    expect(screen.queryByRole('img')).toBeNull();
    expect(p.onOpen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Add phone camera' }));
    expect(p.onOpen).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('dialog', { name: 'Use a phone as another camera' });
    expect(within(dialog).getByRole('img', { name: /QR code/ })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('The video stays on each phone');
  });

  it('copies the link', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: 'Add phone camera' }));
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('Link copied.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(URL);
  });

  it('lists phones with what each is used for, and removes one', async () => {
    const p = setup({
      phones: [phone(1), phone(2, false)],
      views: [{ id: 1, view: 'side', lead: true, front: false }],
    });
    const list = screen.getByRole('list', { name: 'Connected phones' });
    expect(list).toHaveTextContent('Side view, counting');
    expect(list).toHaveTextContent('Connecting…');
    await userEvent.click(screen.getByRole('button', { name: 'Remove phone 2' }));
    expect(p.onRemove).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('does not offer to remove a phone while reconnecting', () => {
    setup({ status: 'reconnecting', phones: [phone(1)] });
    expect(screen.getByRole('button', { name: 'Remove phone 1' })).toBeDisabled();
  });

  it('names only the checks an exercise has', () => {
    expect(frontChecksText([{ id: 'leaning_sideways' }])).toBe('whether you lean to one side');
    expect(frontChecksText([{ id: 'knees_caving' }])).toContain('knees');
    expect(frontChecksText(undefined)).toBeNull();
  });

  it('hides the code when both places are taken', async () => {
    setup({ phones: [phone(1), phone(2)] });
    await userEvent.click(screen.getByRole('button', { name: 'Manage phone cameras' }));
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent('2 phones are connected');
  });

  it('warns that a phone cannot open localhost', async () => {
    setup({ url: 'http://localhost:8090/camera#tok' });
    await userEvent.click(screen.getByRole('button', { name: 'Add phone camera' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Phones can’t open this address');
  });

  it('shows an error with a way to get a new code', async () => {
    const p = setup({ status: 'off', url: null, error: 'The phone link ran out.' });
    expect(screen.getByRole('alert')).toHaveTextContent('The phone link ran out.');
    await userEvent.click(screen.getByRole('button', { name: 'Add phone camera' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show a new code' }));
    expect(p.onOpen).toHaveBeenCalledTimes(2);
  });

  it('words what a phone sees', () => {
    const at = (view: 'front' | 'back' | null, front = false) =>
      phoneStatusText(phone(1), { id: 1, view, lead: false, front });
    expect(at('front', true)).toBe('Front view, checking your form');
    expect(at('back')).toBe('Sees your back');
    expect(at(null)).toBe('Can’t see you yet');
    expect(phoneStatusText(phone(1), undefined)).toBe('Connected, no picture right now');
  });
});
