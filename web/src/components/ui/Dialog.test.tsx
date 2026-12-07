import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function cancel(el: HTMLElement) {
  const ev = new Event('cancel', { cancelable: true });
  fireEvent(el, ev);
  return ev;
}

describe('Dialog', () => {
  it('labels itself by its title with a generated id', () => {
    render(
      <>
        <Dialog open onClose={() => undefined} title="One">
          x
        </Dialog>
        <Dialog open onClose={() => undefined} title="Two">
          y
        </Dialog>
      </>,
    );
    expect(screen.getByRole('dialog', { name: 'One' })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Two' })).toBeInTheDocument();
    expect(document.querySelectorAll('[id="dialog-title"]')).toHaveLength(0);
  });

  it('lets Esc (cancel) through by default', () => {
    render(
      <Dialog open onClose={() => undefined} title="T">
        x
      </Dialog>,
    );
    expect(cancel(screen.getByRole('dialog')).defaultPrevented).toBe(false);
  });

  it('keeps the dialog open on Esc and ignores Close when not dismissible', () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="T" dismissible={false}>
        x
      </Dialog>,
    );
    expect(cancel(screen.getByRole('dialog')).defaultPrevented).toBe(true);
    expect(screen.getByRole('dialog')).toHaveAttribute('open');
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
