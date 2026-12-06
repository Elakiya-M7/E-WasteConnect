# MASTER PROMPT 1 — BUILD COMPLETE E-WAYLINK APPLICATION

Act as a senior full-stack developer, software architect, database designer and UI/UX designer.

Build a complete, functional, full-stack web application named **E-WayLink**.

Tagline: **Connecting Collectors to Recyclers.**

Do not create only a UI prototype. Build the frontend, backend, MySQL database integration, APIs, business logic and all major features. All buttons, forms, dashboards and workflows must work.

## 1. Project objective

E-WayLink connects independent waste collectors directly with suitable verified recyclers.

Collectors often have small quantities of recyclable waste. Individual quantities may not meet a recycler's minimum order quantity (MOQ). E-WayLink combines compatible nearby waste lots into clusters so recyclers can source sufficient material.

The platform must support all recyclable waste categories, NOT only e-waste:

- Paper and cardboard
- Plastic
- Metals
- Glass
- E-waste
- Other accepted recyclable materials

Do not treat all waste as interchangeable. Match each lot only with recyclers that accept its material and quality grade. Batteries and other specially regulated waste must have appropriate separate handling requirements.

## 2. Technology stack

Frontend:
- React.js
- Vite
- JavaScript
- HTML5
- CSS3
- Tailwind CSS
- React Router
- Axios
- React Leaflet
- Leaflet with OpenStreetMap

Backend:
- Node.js
- Express.js
- JavaScript using CommonJS consistently
- mysql2 for MySQL database access
- JWT authentication
- bcrypt password hashing
- Multer for uploads
- Cloudinary for image storage
- Socket.IO for live notifications
- node-cron for scheduled fallback checks
- Zod or express-validator for validation

Database:
- MySQL
- Database name: ewaylink_db
- Use relational tables, primary keys, foreign keys, indexes and appropriate constraints.
- Use parameterized SQL queries.
- Use database transactions for critical operations.

Integrations:
- Gemini API for optional AI material classification and Tamil/Tanglish intent understanding.
- Browser Web Speech API and Google Cloud Speech-to-Text / Text-to-Speech where configured.
- qrcode for QR generation.
- html5-qrcode for scanning.
- Cloudinary for images and evidence.
- OpenStreetMap for maps.

Do not use MongoDB or Mongoose.

## 3. User roles

Create three roles:

### Collector
- Register and log in.
- Create recyclable waste lots.
- Upload waste photos.
- Enter material type, approximate weight, quality and location.
- View compatible clusters.
- View recycler offers and rates.
- Receive pickup notifications.
- View QR handover details.
- View collector-side and recycler-side weights.
- View payment status and digital receipts.
- Raise disputes and upload evidence.
- View complete transaction history.

### Recycler
- Register and log in.
- Submit business details and authorisation information.
- Admin verification is required before participating in transactions.
- Select accepted material categories and grades.
- Configure MOQ, indicative rate, location, pickup availability and other acceptance terms.
- View matching clusters.
- Accept or reject offers.
- Create material requirements with quantity and deadline.
- View pickup details and scan QR.
- Enter final verified weight and accepted rate.
- Confirm transaction and payment status.

### Admin
- Secure admin login.
- View and manage collectors and recyclers.
- Verify or reject recycler accounts and authorisation documents.
- Monitor waste lots, clusters, recycler requests and pickups.
- Monitor weights, payments and disputes.
- Suspend suspicious accounts.
- View platform statistics and activity.

Admin is a platform administrator, NOT a government regulator.

## 4. Main application workflow

Implement the following complete workflow:

1. User registers and logs in.
2. User is redirected to the correct role-based dashboard.
3. Collector creates a waste lot with material category, estimated weight, quality, photo and location.
4. Backend validates the data and stores the lot.
5. System finds compatible verified recyclers.
6. System groups nearby compatible lots into geo-clusters.
7. Recycler can view and accept a suitable cluster or offer.
8. Once a cluster is accepted, pickup is scheduled.
9. Collector and recycler receive notifications.
10. QR code is generated for the pickup/transaction.
11. Collector-side initial weight and recycler-side final verified weight are recorded separately.
12. Discrepancies are flagged.
13. Final accepted quantity, price and deductions are confirmed.
14. Payment status is updated.
15. A digital transaction receipt is generated.
16. Collector can view the transaction in history or raise a dispute.

Do not skip any of these workflow steps.

## 5. Core feature: Dynamic Geo-Cluster Pooling

This is a major feature.

Create backend logic to group nearby collectors' compatible waste lots.

Example:
- Collector 1: 50 kg paper
- Collector 2: 80 kg paper
- Collector 3: 70 kg paper
- Collector 4: 100 kg paper
- Total: 300 kg

If a compatible recycler has an MOQ of 300 kg, the cluster becomes eligible.

Rules:
- Only same or explicitly compatible material categories can be grouped.
- Respect quality and grade requirements.
- Use collector coordinates and the Haversine formula to calculate proximity.
- Use a configurable initial clustering radius, such as 3 km.
- Match clusters to verified recyclers based on accepted material, quality, MOQ, location, indicative rate and pickup availability.
- Do not group unrelated waste categories.
- Do not promise a cluster to multiple recyclers simultaneously.
- Maintain cluster members and each collector's individual contribution.
- Track cluster status and quantity changes.
- Prevent duplicate lot assignment.
- Make radius and matching settings configurable.

Use a map to display collector lots, clusters and recycler locations.

## 6. Core feature: 10-Day Intelligent Recycler Fallback

Implement this exact business logic.

Example:
- Recycler A requests 500 kg paper.
- After 10 days, only 320 kg is available.
- Recycler A's MOQ is not met.

At the 10-day mark:
1. Notify Recycler A that only 320 kg is available and the requested 500 kg has not been achieved.
2. Give Recycler A two choices:
   - Continue waiting for the remaining quantity, subject to a defined extension period.
   - Close or decline the current request and release the available quantity for alternative matching.
3. If Recycler A chooses to continue waiting, keep the quantity reserved for that request and do not offer it to another recycler.
4. If Recycler A closes or declines the request, release the quantity for alternative matching.
5. Search other verified recyclers that accept the same material and quality.
6. Check their MOQ, location, rate, pickup availability and acceptance conditions.
7. Offer the available cluster quantity to suitable alternative recyclers.
8. Alternative recycler must explicitly accept the offer.
9. Display the alternative rate and terms to collectors.
10. Collectors must confirm before reassignment and pickup.
11. If no suitable recycler is found, keep the cluster pending and notify affected collectors.

Never automatically transfer waste to another recycler without acceptance and collector confirmation.

Use node-cron to check expired requests. Store request dates, deadlines, fallback status, extension dates and decision history in MySQL.

Make the extension period configurable. Do not silently delete or lose the original request.

## 7. Dual-Weight Verification

Record two separate values:
- Collector-side initial weight.
- Recycler-side final verified weight.

Calculate the difference and percentage difference.

Flag discrepancies above a configurable tolerance.

Do not overwrite the original weight. Keep timestamps, user IDs and evidence for both records.

Final payment must use the agreed accepted weight, not an unverified estimate.

## 8. Evidence-Based Dispute Resolution

Store evidence linked to the relevant transaction:
- Initial waste photo.
- Collector-side weight evidence.
- Recycler-side weight evidence.
- QR handover record.
- Accepted rate.
- Deductions.
- Payment status and reference.
- Timestamps.
- Dispute description and supporting photos.
- Admin resolution and resolution notes.

Allow collectors to raise disputes and admins to review and resolve them.

## 9. Recycler-linked payment workflow

Calculate the payable amount based on the final accepted quantity and confirmed rate.

Example:
295 kg × ₹20 = ₹5,900.

Show:
- Accepted quantity.
- Agreed rate per kg.
- Gross amount.
- Approved deductions, if any.
- Final payable amount.
- Payment status.

For the initial application, implement a working simulated payment workflow with statuses such as Pending, Processing, Paid and Failed.

Keep payment records and transaction history in MySQL.

Design the payment module so a payment provider can be integrated later. Do not falsely claim that simulated payments are escrow or real bank transfers.

## 10. Tamil Voice Assistant

Create a voice assistant for collectors.

Example user command:
"Enkitta 20 kilo paper irukku."

Expected flow:
1. Capture the spoken input.
2. Convert it into text using available speech recognition.
3. Understand the material and approximate quantity.
4. Ask the collector to confirm the extracted details.
5. After confirmation, create or prefill the waste lot form.
6. Provide Tamil speech or readable Tamil response where supported.

Support Tamil and Tamil-English mixed expressions as far as the configured speech service permits.

Provide a normal text-based alternative if voice recognition is unavailable.

Never create a waste lot based on uncertain speech without user confirmation.

Keep API keys in backend environment variables.

## 11. Camera and image upload

Allow collectors to capture or upload waste photos using mobile camera or file selection.

Use:
- HTML camera/file input or React camera component.
- Multer in backend.
- Cloudinary for secure image storage.

Store image URLs and relevant Cloudinary public IDs in MySQL.

Use uploads for waste lots, weight evidence and disputes.

Validate file type and size. Do not expose Cloudinary secrets in frontend code.

## 12. AI material classification

Use Gemini Vision API if configured.

The AI can suggest categories such as paper, plastic, metal, glass or e-waste from an uploaded image.

Rules:
- Show the AI result as a suggestion.
- Allow collector correction.
- Store AI-suggested and user/recycler-confirmed categories separately.
- Do not claim AI can determine exact weight from an image.
- Provide manual category selection if AI is unavailable.

## 13. QR handover

Generate a unique QR code for the pickup or transaction.

At handover:
- Recycler scans the QR.
- Backend validates the QR against the correct pickup.
- Record handover time and status.
- Prevent duplicate or unauthorised scans.
- Continue to weight verification after successful handover.

## 14. Maps and location

Use React Leaflet and OpenStreetMap.

Show:
- Collector lot locations.
- Cluster locations.
- Recycler locations.
- Pickup location.

Allow location entry with user permission and manual location fallback.

Use Haversine distance for proximity calculations.

Do not fabricate live GPS tracking or real road-routing data. Show only data actually available.

## 15. Notifications

Use Socket.IO for live application notifications.

Examples:
- Lot created.
- Cluster updated.
- MOQ reached.
- Recycler offer received.
- Recycler accepted or rejected.
- 10-day fallback initiated.
- Recycler chose to continue waiting or close request.
- Alternative recycler accepted.
- Pickup scheduled.
- QR handover completed.
- Weight discrepancy detected.
- Payment completed.
- Dispute updated.

Store important notifications in MySQL so users can view them later.

## 16. Database design

Create a normalized MySQL schema with appropriate relationships.

Include tables for at least:
- users
- collector_profiles
- recycler_profiles
- recycler_documents
- materials
- recycler_materials
- waste_lots
- clusters
- cluster_members
- recycler_requests
- recycler_offers
- pickups
- qr_handovers
- weight_records
- transactions
- payments
- disputes
- dispute_evidence
- notifications
- location_records
- admin_actions

Use suitable data types, indexes, foreign keys, unique constraints and timestamps.

Add SQL schema/initialization scripts and seed data for development.

Never hardcode real credentials.

## 17. Frontend pages and UI/UX

Build a professional, polished, modern and responsive interface.

Required pages:
- Landing page
- Register
- Login
- Collector dashboard
- Add waste lot
- My waste lots
- Clusters and matching offers
- Pickup and QR handover
- Weight verification
- Payments and transaction history
- Disputes
- Recycler dashboard
- Recycler material requirements
- Recycler cluster offers
- Recycler pickup and verification
- Admin dashboard
- Admin recycler verification
- Admin cluster/transaction monitoring
- Admin dispute management
- Profile and settings

UI DESIGN REQUIREMENTS — VERY IMPORTANT:

Do NOT use a generic AI-generated dashboard template.

Create a distinctive, premium, clean and professional sustainability-tech interface.

- Use a refined forest-green / deep-teal / warm-neutral palette with restrained accent colours.
- Use a consistent typography system with readable fonts such as Inter or Manrope.
- Use clear, comfortable font sizes and line heights.
- Body text should generally be 14–16px; important page headings should have a clear hierarchy.
- Do not make text tiny, oversized, crowded or difficult to read.
- Use generous spacing, consistent alignment and balanced layouts.
- Use clean cards, subtle borders, restrained shadows and clear visual hierarchy.
- Use polished forms with labels, validation messages and helpful placeholders.
- Create attractive charts and status indicators only where meaningful.
- Make tables readable, properly spaced and responsive.
- Use meaningful icons consistently.
- Create a professional sidebar and top navigation.
- Use clear empty states, loading states, success messages and error states.
- Include confirmation dialogs for important actions.
- Make every page visually consistent.
- Ensure responsive desktop, tablet and mobile layouts.
- Avoid excessive gradients, excessive animations, emoji-heavy UI and unnecessary decorative elements.
- Use accessible colour contrast and keyboard-friendly controls.

The landing page must explain the collector-to-recycler connection and show the main workflow clearly.

Create separate role-based dashboards with relevant information, not the same dashboard for every role.

## 18. Security and code quality

- Hash passwords with bcrypt.
- Use JWT authentication.
- Protect all role-specific routes and APIs.
- Validate every request on the backend.
- Use parameterized SQL queries.
- Add proper CORS configuration.
- Use environment variables for secrets.
- Do not expose API keys.
- Add error-handling middleware.
- Prevent duplicate lot assignments and duplicate payments.
- Use MySQL transactions for critical operations.
- Keep code readable and modular.
- Do not create fake success responses.
- Do not leave important buttons non-functional.

## 19. Folder structure and implementation

Create a clean project structure with separate Frontend and Backend directories.

Use modular React components, pages, layouts, route protection, API services and reusable UI components.

Backend should have separate routes, controllers, services, middleware, database configuration, scheduled jobs and utility functions.

Create:
- `.env.example`
- `.gitignore`
- SQL schema and seed files
- README with setup instructions
- API documentation
- Clear commands to install and run the application

Use consistent CommonJS syntax in the backend.

## 20. Final execution requirements

Before finishing:
- Install all required dependencies.
- Connect frontend to backend.
- Connect backend to MySQL.
- Implement actual APIs for the features.
- Ensure frontend forms call the real APIs.
- Ensure role-based dashboards load actual database data.
- Ensure all major workflows work end-to-end.
- Do not substitute static mock data for actual application functionality.
- If an external API key is unavailable, implement a clear configuration-dependent fallback rather than pretending it works.
- Do not skip features silently.

First inspect the currently opened project folder. If it is empty, create the project from scratch. If files already exist, inspect and preserve useful work instead of overwriting blindly.

Build the application in a logical order, but complete the full requested application. Do not stop after creating only the frontend or folder structure.

At the end, provide:
1. Completed folder structure.
2. Database setup instructions.
3. `.env` configuration instructions.
4. Exact installation and run commands.
5. Implemented feature checklist.
6. Any external API configuration still required.
7. Known limitations and testing instructions.

The final result must be a working E-WayLink full-stack application, not just a design mockup.