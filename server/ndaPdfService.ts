import fs from 'fs';
import path from 'path';
import type { StoredNdaSignature, StoredNdaVersion } from './db.ts';

function resolveDataDir(): string {
  let dir = process.env.NEXORA_DATA_DIR || path.join(process.cwd(), 'data');
  if (!process.env.NEXORA_DATA_DIR && (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION)) {
    dir = path.join('/tmp', 'nexora_data');
  }
  const pdfDir = path.join(dir, 'nda_pdfs');
  try {
    if (!fs.existsSync(pdfDir)) {
      fs.mkdirSync(pdfDir, { recursive: true });
    }
    return pdfDir;
  } catch {
    const tmpPdfDir = path.join('/tmp', 'nexora_data', 'nda_pdfs');
    if (!fs.existsSync(tmpPdfDir)) {
      fs.mkdirSync(tmpPdfDir, { recursive: true });
    }
    return tmpPdfDir;
  }
}

export function getPrivateNdaPdfDir(): string {
  return path.resolve(resolveDataDir());
}

export function getSafeNdaPdfPath(signatureId: string): string {
  const cleanId = String(signatureId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) {
    throw new Error('Invalid signature identifier.');
  }
  const baseDir = getPrivateNdaPdfDir();
  const targetPath = path.resolve(baseDir, `${cleanId}.pdf`);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid PDF path.');
  }
  return targetPath;
}

function formatSigningDate(isoDate: string): string {
  try {
    const d = new Date(isoDate);
    if (!isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  } catch {}
  return isoDate.split('T')[0] || isoDate;
}

function buildRenderedTextWithFields(
  fullText: string,
  signature: StoredNdaSignature
): string {
  const signingDate = formatSigningDate(signature.signed_at);
  const sigNote = signature.signature_image
    ? `${signature.typed_signature} (Typed & Drawn E-Signature)`
    : `${signature.typed_signature} (Typed E-Signature)`;

  return fullText
    .replace('[Full legal name (as on CNIC)]', `Full legal name (as on CNIC): ${signature.full_legal_name}`)
    .replace('[CNIC / ID number]', `CNIC / ID number: ${signature.cnic_id_number}`)
    .replace('[Date of birth]', `Date of birth: ${signature.date_of_birth}`)
    .replace('[Address]', `Address: ${signature.address}`)
    .replace('[City and country]', `City and country: ${signature.city_country}`)
    .replace('[Email]', `Email: ${signature.email}`)
    .replace('[Phone / WhatsApp]', `Phone / WhatsApp: ${signature.phone}`)
    .replace(
      '[CHECKBOX: I confirm that I am at least 18 years old and have read and understood this Agreement.]',
      `[CONFIRMED] I confirm that I am at least 18 years old and have read and understood this Agreement.`
    )
    .replace('[typed full name]', signature.typed_signature)
    .replace('[auto from the field above]', signature.cnic_id_number)
    .replace('[Place]', signature.place)
    .replace(/\[auto: signing date\]/g, signingDate)
    .replace('[typed name and/or drawn signature]', sigNote);
}

export async function generateSignedNdaPdf(
  signature: StoredNdaSignature,
  ndaVersion: StoredNdaVersion
): Promise<{ buffer: Buffer; filePath: string; filename: string }> {
  const filename = `Nexora-Contributor-NDA-v${ndaVersion.version}-${signature.user_id}.pdf`;
  const filePath = getSafeNdaPdfPath(signature.id);
  const pdfkitModule = await import('pdfkit');
  const PDFDocument = (pdfkitModule as any).default || pdfkitModule;

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 50, bottom: 55, left: 50, right: 50 },
      info: {
        Title: `${ndaVersion.title} (v${ndaVersion.version})`,
        Author: 'Nexora Workforce',
        Subject: `Signed Contributor NDA - ${signature.full_legal_name}`,
        Keywords: `Nexora Workforce, NDA, v${ndaVersion.version}, ${signature.id}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header Banner
    doc
      .rect(0, 0, doc.page.width, 78)
      .fill('#0f172a');

    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(16)
      .text('NEXORA WORKFORCE', 50, 22);

    doc
      .fillColor('#94a3b8')
      .font('Helvetica')
      .fontSize(9)
      .text(`Executed Contributor Non-Disclosure Agreement • Version ${ndaVersion.version}`, 50, 44);

    doc
      .fillColor('#38bdf8')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(`Signature ID: ${signature.id}`, 50, 44, { align: 'right', width: doc.page.width - 100 });

    doc.moveDown(3);
    doc.y = 95;

    // Executed Agreement Body (exact verbatim wording with filled bracket fields)
    const renderedBody = buildRenderedTextWithFields(ndaVersion.full_text, signature);
    const lines = renderedBody.split('\n');

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) {
        doc.moveDown(0.5);
        continue;
      }

      const isSectionHeading =
        /^\d+\.\s+[A-Z]/.test(line) ||
        line === 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT' ||
        line === 'Contributor details (to be filled in by the Contributor)' ||
        line === 'Signatures' ||
        line === 'For the Contributor' ||
        line === 'For Nexora Workforce';

      if (line === 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT') {
        doc
          .fillColor('#0f172a')
          .font('Helvetica-Bold')
          .fontSize(12.5)
          .text(line, { align: 'left' });
        doc.moveDown(0.2);
      } else if (isSectionHeading) {
        doc.moveDown(0.2);
        doc
          .fillColor('#0f172a')
          .font('Helvetica-Bold')
          .fontSize(10.5)
          .text(line);
      } else {
        doc
          .fillColor('#1e293b')
          .font('Helvetica')
          .fontSize(9.5)
          .text(line, { lineGap: 2.5 });
      }
    }

    // Drawn Signature Image (if supplied)
    if (signature.signature_image && signature.signature_image.startsWith('data:image/png;base64,')) {
      try {
        const base64Data = signature.signature_image.replace(/^data:image\/png;base64,/, '');
        const imgBuffer = Buffer.from(base64Data, 'base64');
        if (doc.y > doc.page.height - 170) {
          doc.addPage();
        }
        doc.moveDown(0.8);
        doc
          .fillColor('#475569')
          .font('Helvetica-Bold')
          .fontSize(9)
          .text('Contributor Drawn Signature:');
        doc.moveDown(0.3);
        const boxY = doc.y;
        doc
          .rect(50, boxY, 220, 68)
          .stroke('#cbd5e1');
        doc.image(imgBuffer, 56, boxY + 4, { fit: [208, 60] });
        doc.y = boxY + 76;
      } catch {
        // Ignore malformed image buffer safely
      }
    }

    // Cryptographic Execution Certificate Footer
    if (doc.y > doc.page.height - 130) {
      doc.addPage();
    }
    doc.moveDown(1);
    const certY = doc.y;
    doc
      .rect(50, certY, doc.page.width - 100, 78)
      .fill('#f8fafc')
      .stroke('#cbd5e1');

    doc
      .fillColor('#0f172a')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text('ELECTRONIC EXECUTION & INTEGRITY RECORD', 62, certY + 10);

    doc
      .fillColor('#334155')
      .font('Helvetica')
      .fontSize(8)
      .text(`Record ID: ${signature.id}   |   NDA Version: ${ndaVersion.version}   |   Signed At (UTC): ${signature.signed_at}`, 62, certY + 26)
      .text(`Document SHA-256: ${signature.nda_text_hash}`, 62, certY + 40)
      .text(`Executed by: ${signature.full_legal_name} (${signature.user_email})   |   IP: ${signature.ip_address || 'recorded'}`, 62, certY + 54);

    doc.end();
  });

  try {
    fs.writeFileSync(filePath, buffer);
  } catch (err) {
    console.warn('[NDA PDF] Unable to cache PDF file to disk:', err);
  }

  return { buffer, filePath, filename };
}

export async function getOrGenerateNdaPdf(
  signature: StoredNdaSignature,
  ndaVersion: StoredNdaVersion
): Promise<{ buffer: Buffer; filename: string }> {
  const filename = signature.pdf_filename || `Nexora-Contributor-NDA-v${ndaVersion.version}-${signature.user_id}.pdf`;
  try {
    const filePath = getSafeNdaPdfPath(signature.id);
    if (fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      if (buffer.length > 0) {
        return { buffer, filename };
      }
    }
  } catch {}
  const generated = await generateSignedNdaPdf(signature, ndaVersion);
  return { buffer: generated.buffer, filename: generated.filename };
}
