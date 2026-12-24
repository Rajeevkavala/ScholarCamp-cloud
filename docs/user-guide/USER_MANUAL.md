# Student manual

Use a fictional profile throughout. The examples below follow one student applying for a catalogue developer role. If you already have records, your version numbers and totals will differ.

## 1. Open your account

Open http://127.0.0.1:3000/ in Chrome. **Service health** should show a status of ok. Return to the welcome page, select **Open demo account →**, choose **Student A** and select **Sign in**. If the link is missing, ask the person running the app to start the local demo. **Account recovery** cannot send email. Use **Sign out** before switching students. Anyone with access to this computer can choose either identity.

## 2. Create or revise a profile

From the dashboard at `/account`, choose **Open or resume your profile** or **Start profile**. In `/profile`, enter B.Tech, CSE, Sample College of Engineering, 2027, CGPA 8.40 and scale 10. Add advanced skills Java, SQL and the project “Built a Java catalogue with SQL”. Check **No work experience yet**. Enter Catalogue developer, Hyderabad, Hybrid and July 2027. Select Sample Student as your synthetic name if you want to try local application practice.

**Save draft** keeps unfinished details. **Confirm entered details** makes a revision available to other features. The complete example shows 13 of 13. Correct a grade by reopening the form and confirming another revision. Avoid repeating a skill at two levels. A draft alone cannot supply confirmed evidence.

## 3. Read the dashboard

After signing in, open **Profile completion**, **Résumé readiness** and the saved-job, assessment, application and deadline cards. After saving one job, **View saved jobs** should list it. Use **View submissions** to check what you actually recorded as applied. Preparing a document does not change this count. Correct a count at its source, then reload. If you see **Dashboard unavailable**, use **Try again** after fixing storage. Missing totals have no numeric meaning.

## 4. Upload, extract and review

Choose **Upload or download a résumé** at `/resumes`. Select the fictional Sample.pdf with **Choose a résumé**, then **Upload résumé**. Use **Download Sample.pdf** to retrieve the original. Open **Review Sample.pdf** and select **Extract text**. Keep your manual degree and skills, include Library inventory separately, reject the uncertain internship, then choose **Save reviewed facts**. Under **View confirmed résumé facts**, check PDF line 2. Repeat with Sample.docx on a separate fictional profile to see Word evidence.

Review each line before saving. Reopen the review to correct a decision where available. Editing a fact leaves the uploaded bytes intact. Files must be PDF or DOCX up to 4 MiB. Encrypted documents are refused. Extraction supports up to 20 PDF pages and 64 KiB of text. Scans may need manual entry because the app has no OCR service.

## 5. Edit, compare and restore résumés

Choose **Edit résumé and view versions** from the résumé area. On `/resumes/editor`, check the wording, use **Move Projects up**, then **Jump to preview** and **Save new version**. **Open V1** should show Education, Projects and Skills in that order for the example. To change text, save another version. Open **Version history**, choose two revisions and **Compare versions**. After V2, **Restore V1 as V3** preserves V2. Unsaved preview changes disappear on reload.

## 6. Export a searchable PDF

Open a saved version and select **Export V1 on A4** or the equivalent version number. Try **Compact**, check the page breaks and choose **Print / Save as PDF**. Select Save as PDF in Chrome. Search the resulting file for Library inventory. If wording overflows, edit and save a new revision before exporting again. Changing the print layout leaves the saved content intact. Physical printing depends on the device.

## 7. Import a fictional job

Select **Import a job** at `/jobs`. Use Catalogue developer at Example Catalogue Studio. Enter “Build a catalogue using Java and SQL. Docker preferred.” Set required skills to Java, SQL and preferred skills to Docker. Choose Hyderabad, Hybrid, open to freshers, zero minimum years and 2027 graduation. Use https://example.invalid/jobs/catalogue as an inert source and a deadline three days ahead.

Select **Import job** and **View opportunity and save**. Repeating the same import should flag a duplicate. Review any changed listing as a separate snapshot. A pasted address is evidence only. Avoid visiting it or treating imported terms as verified.

## 8. Find jobs and save searches

Open **Find opportunities** at `/jobs/discover`. Filter by Java, location Hyderabad and employer, then **Search jobs**. Open the result and choose **Save job**. Use **Saved jobs** to find it later or **Unsave job** to remove the bookmark. **Clear filters** restores the broader list. Unknown fields may exclude a listing from strict filters.

Try **Synthetic Greenhouse feed** or **Synthetic Lever feed**, then **Run synthetic check**. Use **Source status** and **View previous snapshot** to compare versions. Choose **Save this search**, then **Saved searches** and **Run this search** to revisit matches. Dismiss a match you no longer need. These fixtures use fictional boards. No employer is contacted and no alert is sent.

## 9. Check keywords and candidate fit

On an opportunity, select **Check ATS keyword coverage**, choose V1, review terms and choose **Confirm and check**. The example covers 100% of required terms and 0% of preferred terms. Open the evidence for each match. Use **Review latest terms** to correct the rubric. Matching a word cannot establish proficiency.

Select **Check candidate fit** with the confirmed profile and reviewed listing. Verify the graduation and experience rules. The example earns 75 of 85 known points, or 88.2%. Choose **Record fit assessment** to add it to the dashboard. After editing the profile, **Recalculate with latest details**. An unknown value is missing evidence. Neither score predicts hiring.

## 10. Tailor a version and review suggestions

From the coverage report choose **Tailor V1 for this job**. Accept **Lead with relevant sections**, compare the preview, then **Save as new version**. V2 should put Projects first. Open **Compare keyword coverage** to see what changed. Use **Draft skill highlights** for a local suggestion based on selected confirmed skills. Review the wording, accept it or **Discard suggestion**. Never add Docker solely to improve a score. Reopen V1 or restore it into another revision to reverse the wording.

## 11. Prepare a cover letter

From a saved opportunity open **Cover letters** and select **Use résumé V2**. Check the cited project, edit the local draft and select **Save new letter version**. Open **Edit latest letter** to revise it. **Restore L1 as a new version** retains the newer letter. To attach one, open **Cover letters for this attempt** from a Preparing attempt and approve the matching letter and résumé. A different job or revision may be incompatible. **Copy letter** only copies text. It does not send email.

## 12. Track an application

Open **Track application** on a saved job and choose **Track as Saved**. Select V2 and **Start preparing**. Visit **Application tracker** at `/jobs/applications` and switch between **Table view** and **Board view**. For this fictional exercise only, **Record Applied** adds a local event. The timeline should read Saved, Preparing, Applied. Nothing is submitted to an employer.

If you recorded an interview too early, expand **Reverse latest status**, give a reason and choose **Reverse Interview**. The correction remains visible. After closing a prior attempt, use **Start a new attempt** only for an intentional retry. Refresh before acting from an old tab.

## 13. Keep notes, schedules and CSV records

Open an attempt and choose **Private details**. Add a sample note such as “Review library demo”, an interview date, local time 14:00 and UTC offset +05:30. Add a follow-up date and **Save private details**. Check the displayed time. Reopen to edit or use **Reschedule follow-up** and **Complete follow-up**. An incorrect offset changes the instant. Nothing is added to a calendar.

In **Table view**, set status or date filters, then **Apply filters** and **Download filtered CSV**. Compare the rows with the visible attempts. **Clear filters** before exporting everything. Exported files remain outside the app and must be managed separately.

## 14. Rehearse an application safely

Confirm a synthetic name and save a résumé first. From the fictional opportunity select **Prepare local preview**, select V2 and a practice group such as Blue, then **Save draft and preview**. Missing fields are called out. Use **Edit draft** to change Blue to Green or **Cancel and delete draft** before confirmation. Open **Review local practice**, check the answers and acknowledge the local exercise before choosing **Confirm local practice**.

Expect one receipt and a practice event. An existing Preparing attempt stays Preparing. Check the receipt before retrying a lost response. A confirmed receipt is historical evidence. There is no external form submission, live registration or file transfer.

## 15. Review a social profile

Choose **Social profile audit** at `/social/java`. Paste fictional wording such as “Student building library tools”. Choose **Review draft** and review for Java developer or Data analyst. Accept only supported changes, such as Java (advanced), and save a new role-specific version. **Copy reviewed text** makes a local copy. Use the latest draft editor for corrections. Confirm missing skills on your profile first. The app never signs in to a social network.

## 16. Plan networking and referrals

Open **Networking drafts** at `/network` and **Add contact**. Use a fictional recruiter at Example Catalogue Studio. Select a confirmed project, **Preview local draft**, check the wording and **Save draft**. **Save wording** revises it. **Set reminder** records one follow-up. Reschedule or complete it locally. **Mark as sent manually** and **Record reply** only record your own history. Use **Close entry** when finished.

Under **Company referrals**, match the contact with the same company and pinned job. Choose **Preview referral** and **Save as planned**. For a fictional request use **Record Requested**, **Update next action** and later **Record Acknowledged** or **Record Declined**. Check **Referral history**. Correct wording before recording a stage. Similar names alone do not establish a match. No outreach occurs.

## 17. Plan a week of learning

Open **Weekly study plan** at `/study`. Choose the Java target, mark Java as a gap, set 45 minutes today and approve the gaps. Select **Approve seven-day plan**. Check the schedule before using **Complete Java · Practice**. A 20-minute practice can leave 25 minutes for the build task. Use **Skip Java · Practice** or **Replan unfinished tasks** if needed. **Open plan V1** shows prior plans. A zero-minute day cannot hold work. The calendar uses UTC and completion is self-reported.

## 18. Practise placement questions and company tracks

Open **Placement practice** at `/placement`. Use **Filter questions**, select **Trace a stack**, bookmark it and choose an answer. **Submit answer** records an attempt and reveals the explanation. Use **Try again** and **Submit another attempt** to correct a mistake. **Schedule review** sets an India-date reminder inside the app. **Clear review date** and **Remove bookmark** reverse those choices. Previous answers stay in history.

Open **Company prep track** at `/placement/track`. Choose **Edit track**, arrange exercises, then **Save track**. Use **Resume** to continue and **View history** to inspect revisions. It shares placement attempts. These are illustrative exercises with no employer affiliation or live code judge.

## 19. Rehearse interviews and simulated voice

Confirm a profile and import a job. Choose **Mock interviews** at `/interviews` or **Practise a mock interview** from the listing. **Start round**, describe the Java catalogue, then **Save draft** or **Record answer**. Resume unfinished work, answer the follow-up or **Skip question** where offered. Choose **Finish round** and read the transcript. Use **Use offline feedback** if offered after a failed suggestion. Edit before recording. Start another round for a fresh transcript.

The normal demo uses text. In an isolated test with **Try voice simulation**, review the consent text and choose **Start simulation**, **Stop and review**, then edit or discard the sample text. **Append reviewed text** inserts it as a draft. Check it before recording. No microphone or real transcription is involved. Absence of the simulation control is expected.

## 20. Review progress

Open **Weekly progress** at `/progress`. Choose **Last seven days** or set dates and **Update dates**. Open **See completion evidence** to trace a recorded task. An application marked Applied and later Interview can contribute to conversion. A practice receipt cannot. If counts differ, check the date range, original attempt and corrections. Adjust the source record to change the report.

## 21. Compare offers

Open **Compare offers** at `/offers`. Use **Edit Offer A terms**, enter a fictional INR offer with 600000 annual fixed cash, and **Save Offer A terms**. Repeat for B with 650000. Edit the assumptions to inspect how guaranteed and recurring amounts differ. Save corrections or **Cancel and return to comparison**. Keep monthly and annual amounts distinct. The comparison uses entered assumptions and cannot calculate authoritative tax or take-home pay.

## 22. Track awards

From **Scholarships and fellowships** at `/scholarships`, use **Filter listings** and find River Atlas Scholarship. **Save listing**, update the evidence checklist and choose **Save progress**. For your own fictional example use **Add manual listing** then **Add unverified listing**. Reopen **Saved history** to revise progress or **Compare selected listings**. Check **Unknown deadlines** separately. The app cannot verify eligibility, guarantee terms or apply for you.

## 23. Choose the next useful action

Return to the dashboard with an approved plan. Read the reason and remaining minutes. **Open study task** may suggest Java practice. A due review can take priority. **Dismiss** hides a suggestion and **Reschedule** defers it to a future UTC day. Review the decision history, then open the underlying plan directly if you want to work sooner. Neither control changes the source task. If no task fits, check the time budget and unfinished work. No background reminder is sent.
