import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DataTable } from './DataTable';
import { DescriptionList } from './DescriptionList';

describe('DataTable', () => {
  it('has a focusable, named scroll region', () => {
    render(
      <DataTable
        caption="Thresholds"
        columns={[{ key: 'a', header: 'A', cell: (r: { a: string }) => r.a }]}
        rows={[{ a: 'one' }]}
        rowKey={(r) => r.a}
      />,
    );
    const region = screen.getByRole('region', { name: 'Thresholds' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toContainElement(screen.getByRole('table', { name: 'Thresholds' }));
  });
});

describe('DescriptionList', () => {
  it('keeps dt and dd as direct children of the row, extra in its own dd', () => {
    const { container } = render(
      <DescriptionList items={[{ term: 'Source', value: 'rules', hint: 'h', extra: <i>bar</i> }]} />,
    );
    const row = container.querySelector('dl > div')!;
    expect([...row.children].map((c) => c.tagName)).toEqual(['DT', 'DD', 'DD']);
    expect(container.querySelector('dl > div > div')).toBeNull();
    expect(screen.getByText('bar').parentElement?.tagName).toBe('DD');
  });
});
