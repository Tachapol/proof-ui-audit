import Link from 'next/link';
import { PILOT_UI_FIXTURES, type FixtureDefinition } from '@/fixtures/fixture-registry';

const EXPECTED_ROLE_BY_ID: Record<string, { label: string; cls: string }> = {
  'pilot-ui-01': { label: 'Defect (Fail)', cls: 'bg-[#FED7C3] text-[#B83B24]' },
  'pilot-ui-02': { label: 'Reference (Pass)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-03': { label: 'Defect (Fail)', cls: 'bg-[#FED7C3] text-[#B83B24]' },
  'pilot-ui-04': { label: 'Reference (Pass)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-05': { label: 'Defect (Fail)', cls: 'bg-[#FED7C3] text-[#B83B24]' },
  'pilot-ui-06': { label: 'Reference (Pass)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-07': { label: 'Defect (Fail)', cls: 'bg-[#FED7C3] text-[#B83B24]' },
  'pilot-ui-08': { label: 'Reference (Pass)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-09': { label: 'Defect / Review', cls: 'bg-[#FEEAA7] text-[#783F04]' },
  'pilot-ui-10': { label: 'Reference (Pass)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-11': { label: 'Large Text (3:1)', cls: 'bg-[#BCEFD5] text-[#0E6B47]' },
  'pilot-ui-12': { label: 'Essential 2D (Review)', cls: 'bg-[#FEEAA7] text-[#783F04]' },
};

const COMPARISON_PAIRS: Array<{
  title: string;
  criterion: string;
  leftId: string;
  rightId: string;
  viewportWidth?: number;
}> = [
  {
    title: 'Text Contrast (UI-01 vs UI-02)',
    criterion: 'WCAG 2.2 SC 1.4.3 (4.5:1)',
    leftId: 'pilot-ui-01',
    rightId: 'pilot-ui-02',
  },
  {
    title: 'Non-Text Contrast (UI-09 vs UI-10)',
    criterion: 'WCAG 2.2 SC 1.4.11 (3:1)',
    leftId: 'pilot-ui-09',
    rightId: 'pilot-ui-10',
  },
  {
    title: 'Target Size (UI-03 vs UI-04)',
    criterion: 'WCAG 2.2 SC 2.5.8 (24×24 CSS px)',
    leftId: 'pilot-ui-03',
    rightId: 'pilot-ui-04',
  },
  {
    title: 'Reflow at 320px (UI-05 vs UI-06)',
    criterion: 'WCAG 2.2 SC 1.4.10',
    leftId: 'pilot-ui-05',
    rightId: 'pilot-ui-06',
    viewportWidth: 320,
  },
  {
    title: 'Text Spacing (UI-07 vs UI-08)',
    criterion: 'WCAG 2.2 SC 1.4.12',
    leftId: 'pilot-ui-07',
    rightId: 'pilot-ui-08',
  },
  {
    title: 'Large Text & Essential 2D Exceptions (UI-11 vs UI-12)',
    criterion: 'WCAG 2.2 SC 1.4.3 (3:1) & SC 1.4.10',
    leftId: 'pilot-ui-11',
    rightId: 'pilot-ui-12',
  },
];

function ScreenPane({
  fixture,
  viewportWidth,
}: {
  fixture: FixtureDefinition;
  viewportWidth?: number;
}) {
  const role = EXPECTED_ROLE_BY_ID[fixture.id];
  return (
    <div className="flex flex-col min-h-0 h-full gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-xs font-semibold text-[#2B2740] truncate">{fixture.name}</span>
        {role && (
          <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 ${role.cls}`}>
            {role.label}
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0 flex justify-center overflow-x-auto">
        <iframe
          src={fixture.path}
          title={fixture.name}
          style={{ width: viewportWidth ? `${viewportWidth}px` : '100%' }}
          className="h-full bg-white rounded-lg border border-[#E6DFF3] block shrink-0"
        />
      </div>
    </div>
  );
}

export default function FixturesCatalogPage() {
  const fixtureMap = new Map(PILOT_UI_FIXTURES.map((f) => [f.id, f]));

  return (
    <div className="h-screen overflow-y-auto snap-y snap-mandatory bg-[#FBF9FF] text-[#2B2740]">
      {COMPARISON_PAIRS.map((pair, idx) => {
        const left = fixtureMap.get(pair.leftId);
        const right = fixtureMap.get(pair.rightId);
        if (!left || !right) return null;

        return (
          <section
            key={pair.title}
            className="h-screen snap-start flex flex-col px-6 py-4 gap-3"
          >
            <div className="flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                {idx === 0 && (
                  <Link
                    href="/"
                    className="text-xs font-medium text-[#7052B8] hover:underline"
                  >
                    &larr; Workspace
                  </Link>
                )}
                <h2 className="text-sm font-bold text-[#2B2740]">{pair.title}</h2>
                {pair.viewportWidth && (
                  <span className="text-[11px] font-mono text-[#5E5A78]">
                    ({pair.viewportWidth}px)
                  </span>
                )}
              </div>
              <span className="text-xs font-mono text-[#5E5A78]">{pair.criterion}</span>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-5">
              <ScreenPane fixture={left} viewportWidth={pair.viewportWidth} />
              <ScreenPane fixture={right} viewportWidth={pair.viewportWidth} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
