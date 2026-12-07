import crypto from 'crypto';

export const NDA_V1_FULL_TEXT = `CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT

Nexora Workforce 

Every contributor must complete, sign and return this Agreement before receiving any project, data or client information.

This Agreement is made between Nexora Workforce, a sole proprietorship owned by Muhammad Ayan, registered in Pakistan under FBR registration no. 3510404771033 ("Nexora"), and the person identified below (the "Contributor"). Nexora and the Contributor are each a "Party".

Contributor details (to be filled in by the Contributor)
[Full legal name (as on CNIC)]
[CNIC / ID number]
[Date of birth]
[Address]
[City and country]
[Email]
[Phone / WhatsApp]
[CHECKBOX: I confirm that I am at least 18 years old and have read and understood this Agreement.]

1. Purpose
Nexora carries out AI data services projects for its clients, such as speech, image and video data collection, transcription, annotation, LLM evaluation and quality review. The Contributor wishes to take part in such projects for Nexora as an independent contributor (the "Purpose"). This Agreement covers every project offered to or carried out by the Contributor for Nexora, now or in the future.

2. Confidential Information
2.1 "Confidential Information" means all information Nexora or its clients give the Contributor, or the Contributor learns, in connection with the Purpose, in any form, whether marked confidential or not, if a reasonable person would understand it to be confidential.
2.2 It includes in particular: (a) the identity of Nexora's clients, end clients and other partners, and the fact that they run a given project; (b) prices, rates, budgets, margins and payment terms; (c) project specifications, guidelines, scripts, prompts, wake words, sample data and acceptance criteria; (d) all audio, video, images, text, transcripts, annotations and other data delivered, received or created ("Project Data"); (e) tools, platforms, accounts, login details, processes and know-how; (f) the content of this Agreement.

3. Obligations of the Contributor
3.1 The Contributor shall: (a) keep Confidential Information strictly confidential; (b) use it only for the work assigned by Nexora; (c) protect it with at least reasonable care, including keeping devices and accounts secure; (d) not copy, record, screenshot, photograph or download it except as needed for the assigned work.
3.2 The Contributor shall not share Confidential Information with anyone, including family, friends, other contributors not on the same project, social media, or WhatsApp/Telegram/other groups, unless Nexora approves in writing.
3.3 The Contributor shall not upload Project Data or client materials to public AI tools (for example chatbots or translation tools), public cloud services, personal email or storage, or any system outside Nexora's instructions, and shall not use them to train or improve any model, unless Nexora approves in writing.
3.4 The Contributor shall not share or lend accounts, passwords or access, and shall not use another person's account.
3.5 The Contributor shall tell Nexora without delay of any loss, leak or unauthorised access to Confidential Information and help limit the damage.

4. Exceptions
Clause 3 does not apply to information the Contributor can show (a) was public before disclosure or becomes public through no fault of the Contributor; (b) the Contributor already lawfully held without a duty of confidence; or (c) was lawfully received from a third party without a duty of confidence. If the law or an authority requires disclosure, the Contributor may disclose only what is required, after notifying Nexora where legally allowed.

5. Clients and non-circumvention
5.1 During this Agreement and for 24 months after it ends, the Contributor shall not, directly or through others, (a) contact, solicit or accept work from any client or end client that Nexora introduced or disclosed to the Contributor, for the same or similar services, without Nexora's prior written consent; or (b) otherwise bypass Nexora in a project disclosed under this Agreement.
5.2 The Contributor shall not tell clients or end clients their rates for Nexora projects, and shall communicate about a project only through Nexora unless Nexora agrees otherwise in writing.
5.3 This Agreement does not create exclusivity. The Contributor may work for others, provided this Agreement is not breached.

6. Personal data and consent
6.1 Project Data may contain personal data of speakers, contributors or other people. The Contributor shall handle it only as instructed by Nexora and in line with applicable data protection law.
6.2 The Contributor shall not collect voice, image, video or other personal data from any person without that person's informed written consent and any release the project requires, and shall give Nexora copies on request. Where the Contributor provides their own voice, image or other personal data for a project, the Contributor agrees that Nexora and its clients may use it for that project as set out in the project's consent form.

7. Ownership, no licence, no obligation
7.1 All Confidential Information and Project Data stay the property of Nexora or its clients. The Contributor receives no licence except the limited right to use them for the assigned work. Work product the Contributor creates for Nexora (including recordings, transcripts and annotations) belongs to Nexora or, at Nexora's direction, its client, and the Contributor assigns all rights in it to Nexora to the extent permitted by law.
7.2 This Agreement does not oblige Nexora to offer any project or pay any amount. Tasks, rates and payment terms are agreed separately in writing (including by message). The Contributor is an independent contributor and not an employee of Nexora.

8. Return and deletion
On Nexora's written request, or when a project or this Agreement ends, the Contributor shall within 7 days return or securely delete all Confidential Information and Project Data, including copies on personal devices, messaging apps and cloud storage, and confirm this in writing.

9. Term
9.1 This Agreement takes effect on the date of the Contributor's signature and continues until either Party ends it with 14 days' written notice (a message is sufficient); a project in progress stays covered until completed.
9.2 The confidentiality obligations continue for 5 years after this Agreement ends. For client identities, Project Data, trade secrets and personal data they continue for as long as the information remains confidential or protected by law.

10. Remedies
10.1 If the Contributor breaches clause 3, 5 or 6, Nexora may suspend or end the Contributor's work, seek an injunction, and claim compensation for its resulting losses, including amounts and claims Nexora or its clients suffer because of the breach.
10.2 The Contributor acknowledges that a breach may cause Nexora serious harm that money alone may not repair.

11. Governing law and courts
This Agreement is governed by the laws of Pakistan. The courts of Lahore, Pakistan have jurisdiction over any dispute, without limiting Nexora's right to seek urgent relief in any competent court.

12. General
12.1 Changes must be in writing. Signed scans, photos and e-signatures are valid, and this Agreement may be signed in counterparts. 12.2 If a clause is invalid, the rest stays valid and the Parties shall replace it with a valid clause that comes closest to its purpose. 12.3 The Contributor may not assign this Agreement. 12.4 This Agreement is made in English. If the Contributor needs it explained in Urdu or another language, the Contributor must ask Nexora before signing; if translated, the English version prevails. 12.5 This Agreement is the entire agreement on confidentiality between the Parties and replaces earlier confidentiality arrangements on the same subject.

Signatures
For the Contributor
Name: [typed full name]
CNIC / ID number: [auto from the field above]
Place: [Place]
Date: [auto: signing date]
Signature: [typed name and/or drawn signature]

For Nexora Workforce
Name: Muhammad Ayan
Title: Proprietor
Place: Kasur, Pakistan
Date: [auto: signing date]
Signature: Muhammad Ayan (typed)`;

export function computeSha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export const INITIAL_NDA_V1 = {
  id: 'nda-v1.0',
  version: '1.0',
  title: 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT',
  full_text: NDA_V1_FULL_TEXT,
  sha256_hash: computeSha256(NDA_V1_FULL_TEXT),
  created_at: '2026-09-01T00:00:00.000Z',
  is_active: true,
  created_by: 'system',
};
