import { PILOT_UI_FIXTURES } from './fixture-registry';

function renderCaseBody(caseNumber: number): string {
  const buttonStyle =
    'min-width:44px;min-height:44px;padding:8px 16px;background:#1e40af;color:#fff;border-radius:6px;border:none;cursor:pointer;';
  const inputStyle =
    'width:100%;min-height:44px;border:1px solid #cbd5e1;border-radius:6px;padding:8px 12px;background:#fff;color:#111827;box-sizing:border-box;';

  if (caseNumber === 1 || caseNumber === 2) {
    const noteColor = caseNumber === 1 ? '#aaa' : '#333';
    return `<section>
      <h2 style="font-size:24px;">Create your account</h2>
      <p id="registration-note" style="color:${noteColor};">Use your email to save your course progress.</p>
      <label for="registration-email">Email address</label>
      <input id="registration-email" name="email" type="email" autocomplete="email" style="${inputStyle}" />
      <button type="button" style="${buttonStyle}margin-top:12px;">Continue</button>
    </section>`;
  }

  if (caseNumber === 3 || caseNumber === 4) {
    const gap = caseNumber === 3 ? 2 : 12;
    const size = caseNumber === 3 ? 18 : 44;
    const days = [16, 17, 18]
      .map(
        (day) =>
          `<button type="button" id="day-${day}" aria-label="November ${day}" style="width:${size}px;height:${size}px;padding:0;flex-shrink:0;background:#1e40af;color:#fff;font-size:12px;line-height:normal;border:none;border-radius:4px;cursor:pointer;">${day}</button>`
      )
      .join('');
    return `<section>
      <h2 style="font-size:24px;">Choose a delivery date</h2>
      <p>Select an available day in November.</p>
      <div style="display:flex;gap:${gap}px;">${days}</div>
    </section>`;
  }

  if (caseNumber === 5 || caseNumber === 6) {
    const width = caseNumber === 5 ? '460px' : '100%';
    return `<section>
      <h2 style="font-size:24px;">Course details</h2>
      <article id="course-card" style="width:${width};padding:16px;box-sizing:border-box;border:2px solid #555;border-radius:8px;">
        <h3>Introduction to product design</h3>
        <p>Learn to plan interfaces, review evidence and explain design decisions.</p>
        <button type="button" style="${buttonStyle}">Add course</button>
      </article>
    </section>`;
  }

  if (caseNumber === 7 || caseNumber === 8) {
    const height = caseNumber === 7 ? '72px' : 'auto';
    const overflow = caseNumber === 7 ? 'hidden' : 'visible';
    return `<section>
      <h2 style="font-size:24px;">Delivery information</h2>
      <p id="delivery-details" data-text-spacing-target="true" style="width:100%;max-width:260px;height:${height};overflow:${overflow};line-height:24px;margin:0;">Your order arrives on Monday. Please keep your phone available so our courier can contact you.</p>
      <button type="button" style="${buttonStyle}margin-top:16px;">Confirm delivery</button>
    </section>`;
  }

  if (caseNumber === 9 || caseNumber === 10) {
    const borderColor = caseNumber === 9 ? '#e0e0de' : '#555';
    return `<section>
      <h2 style="font-size:24px;">Notification settings</h2>
      <label for="notification-email">Send updates to</label>
      <input id="notification-email" name="notificationEmail" autocomplete="email" data-nontext-component="true" type="email" style="${inputStyle}border-color:${borderColor};" />
      <button type="button" style="${buttonStyle}margin-top:12px;">Save settings</button>
    </section>`;
  }

  if (caseNumber === 11) {
    return `<section>
      <h2 id="catalog-title" style="font-size:28px;font-weight:400;color:#888;background:#fff;">Course catalog</h2>
      <p>Explore available courses for this term.</p>
      <button type="button" style="${buttonStyle}">Browse courses</button>
    </section>`;
  }

  return `<section>
    <h2 style="font-size:24px;">Compare quarterly results</h2>
    <p>Compare revenue and costs across quarters.</p>
    <div style="overflow-x:auto;" tabindex="0" role="region" aria-label="Quarterly results">
      <table id="quarterly-table" style="min-width:600px;border-collapse:collapse;">
        <caption>Amounts in thousands of baht</caption>
        <thead>
          <tr>
            <th scope="col" style="padding:12px;border:1px solid #555;">Metric</th>
            <th scope="col" style="padding:12px;border:1px solid #555;">Q1</th>
            <th scope="col" style="padding:12px;border:1px solid #555;">Q2</th>
            <th scope="col" style="padding:12px;border:1px solid #555;">Q3</th>
            <th scope="col" style="padding:12px;border:1px solid #555;">Q4</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" style="padding:12px;border:1px solid #ddd;">Revenue</th>
            <td style="padding:12px;border:1px solid #ddd;">120</td>
            <td style="padding:12px;border:1px solid #ddd;">150</td>
            <td style="padding:12px;border:1px solid #ddd;">180</td>
            <td style="padding:12px;border:1px solid #ddd;">200</td>
          </tr>
          <tr>
            <th scope="row" style="padding:12px;border:1px solid #ddd;">Costs</th>
            <td style="padding:12px;border:1px solid #ddd;">80</td>
            <td style="padding:12px;border:1px solid #ddd;">90</td>
            <td style="padding:12px;border:1px solid #ddd;">100</td>
            <td style="padding:12px;border:1px solid #ddd;">110</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>`;
}

export function buildPilotFixturesBundle(): {
  name: string;
  files: Record<string, string>;
  htmlPages: string[];
} {
  const files: Record<string, string> = {};
  const htmlPages: string[] = [];

  for (const def of PILOT_UI_FIXTURES) {
    const caseNumber = Number(def.id.slice(-2));
    const fileName = `${def.id}.html`;
    htmlPages.push(fileName);
    files[fileName] = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${def.name}</title>
</head>
<body style="margin:0;padding:16px;background:#ffffff;color:#111827;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;">
  <header style="margin-bottom:24px;border-bottom:1px solid #dededb;padding-bottom:16px;">
    <span style="font-size:12px;text-transform:uppercase;letter-spacing:0.05em;color:#4b5563;">Interface study</span>
    <h1 style="font-size:20px;font-weight:600;color:#202123;margin-top:4px;margin-bottom:4px;">${def.name}</h1>
    <p style="font-size:14px;color:#4b5563;margin:0;">${def.description}</p>
  </header>
  <main id="fixture-content">
    ${renderCaseBody(caseNumber)}
  </main>
</body>
</html>`;
  }

  return {
    name: 'Pilot Fixtures (UI-01 to UI-12)',
    files,
    htmlPages,
  };
}
