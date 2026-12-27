
import * as pdfjsLib
    from "https://cdn.jsdelivr.net/npm/pdfjs-dist@5.7.284/build/pdf.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@5.7.284/build/pdf.worker.mjs";


// MARK: - Configuration

const apiBase =
    "https://ltatudiuhozwbufqybxd.supabase.co/functions/v1";

const params =
    new URLSearchParams(window.location.search);

const token = params.get("token");

const $ = id => document.getElementById(id);


// MARK: - Main Elements

const loadingCard = $("loadingCard");
const errorCard = $("errorCard");
const errorMessage = $("errorMessage");
const signingContent = $("signingContent");

const tenantNameElement = $("tenantName");
const requestStatusElement = $("requestStatus");


// MARK: - PDF Elements

const leasePDFViewer = $("leasePDFViewer");
const pdfLoading = $("pdfLoading");
const pdfError = $("pdfError");
const pdfErrorMessage = $("pdfErrorMessage");
const pdfToolbar = $("pdfToolbar");
const pdfPageCount = $("pdfPageCount");


// MARK: - Signature Elements

const signatureCard = $("signatureCard");
const canvas = $("signatureCanvas");
const context = canvas.getContext("2d");

const signatureWrapper = $("signatureWrapper");
const signatureLockedOverlay = $("signatureLockedOverlay");

const clearButton = $("clearSignatureButton");
const replaceButton = $("replaceSignatureButton");

const consentRow = $("consentRow");
const consentCheckbox = $("consentCheckbox");

const acceptButton = $("acceptSignatureButton");
const signatureMessage = $("signatureMessage");


// MARK: - Completion Elements

const finalReviewCard = $("finalReviewCard");
const signedDateText = $("signedDateText");

const completeSigningButton = $("completeSigningButton");
const completionMessage = $("completionMessage");

const testCompletionCard = $("testCompletionCard");


// MARK: - State

let isDrawing = false;
let hasSignature = false;
let signatureAccepted = false;

let lastPoint = null;
let acceptedSignatureDataURL = null;

let signerRole = "tenant";
let documentType = "lease";
let agreementVersion = 1;

let currentPDFURL = null;
let loadedPDFDocument = null;

let pdfRenderGeneration = 0;
let pdfResizeTimer = null;

let pdfReady = false;
let signingAllowed = false;
let isSubmitting = false;
let signingFinished = false;
let agreementSuperseded = false;


// MARK: - Document Labels

function isInspection() {

    return documentType === "inspection";
}

function documentLabel() {

    return isInspection()
        ? "inspection report"
        : "lease";
}


// MARK: - API Error Handling

class EasySignAPIError extends Error {

    constructor(message, code = null) {

        super(message);

        this.code = code;
    }
}

async function readAPIResponse(
    response,
    fallbackMessage
) {

    const data =
        await response.json().catch(() => null);

    if (
        !response.ok ||
        !data ||
        data.success !== true
    ) {

        throw new EasySignAPIError(

            data?.message || fallbackMessage,

            data?.error_code || null
        );
    }

    return data;
}

function isSupersededError(error) {

    return error?.code === "agreement_superseded";
}


// MARK: - Agreement Version Notice

function showAgreementVersion() {

    // Inspections do not use lease versioning.

    if (isInspection()) {

        return;
    }

    let versionCard =
        $("agreementVersionCard");

    if (!versionCard) {

        versionCard =
            document.createElement("section");

        versionCard.id =
            "agreementVersionCard";

        versionCard.className =
            "card";

        const heading =
            document.createElement("div");

        heading.className =
            "section-heading";

        const textContainer =
            document.createElement("div");

        const title =
            document.createElement("h2");

        title.id =
            "agreementVersionTitle";

        const description =
            document.createElement("p");

        description.id =
            "agreementVersionDescription";

        textContainer.append(
            title,
            description
        );

        heading.appendChild(
            textContainer
        );

        versionCard.appendChild(
            heading
        );

        signingContent.prepend(
            versionCard
        );
    }

    const versionTitle =
        $("agreementVersionTitle");

    const versionDescription =
        $("agreementVersionDescription");

    if (agreementVersion > 1) {

        versionTitle.textContent =
            `Revised Agreement — Version ${agreementVersion}`;

        versionDescription.textContent =
            "This agreement replaces a previous version. " +
            "Please review the updated terms before signing. " +
            "All parties must sign this new version. " +
            "Signatures from previous versions do not transfer.";

    } else {

        versionTitle.textContent =
            "Lease Agreement — Version 1";

        versionDescription.textContent =
            "Please review the complete agreement before signing.";
    }
}


// MARK: - Superseded Agreement

function showSupersededAgreement() {

    agreementSuperseded = true;
    signingAllowed = false;
    signingFinished = false;
    signatureAccepted = false;
    hasSignature = false;
    acceptedSignatureDataURL = null;
    pdfReady = false;

    finishDrawing();

    consentCheckbox.checked = false;
    consentCheckbox.disabled = true;

    clearCanvas();

    // Stop any ongoing PDF rendering.

    pdfRenderGeneration += 1;

    clearTimeout(pdfResizeTimer);

    loadedPDFDocument = null;
    currentPDFURL = null;

    leasePDFViewer.replaceChildren();

    signatureCard.classList.add("hidden");
    finalReviewCard.classList.add("hidden");
    testCompletionCard.classList.add("hidden");

    requestStatusElement.textContent =
        "Superseded";

    requestStatusElement.classList.remove(
        "status-badge-success"
    );

    tenantNameElement.textContent =
        "This agreement has been replaced.";

    const errorHeading =
        errorCard.querySelector("h2");

    if (errorHeading) {

        errorHeading.textContent =
            "Agreement Superseded";
    }

    showError(

        "This lease agreement has been replaced by a newer version " +
        "and is no longer available for signing. " +
        "Please use the latest signing invitation sent to your email."
    );

    updateSigningButtons();

    errorCard.scrollIntoView({

        behavior: "smooth",

        block: "center"
    });
}


// MARK: - Load Signing Request

async function loadSigningRequest() {

    try {

        const endpoint =
            `${apiBase}/sign-document-api?token=` +
            encodeURIComponent(token);

        const response =
            await fetch(endpoint, {

                cache: "no-store",

                referrerPolicy: "no-referrer"
            });

        const data =
            await readAPIResponse(

                response,

                "Unable to load the document."
            );

        if (
            data.status === "superseded" ||
            data.is_superseded === true ||
            data.superseded_at != null
        ) {

            showSupersededAgreement();

            return;
        }

        signerRole =
            data.signer_role || "tenant";

        documentType =
            data.document_type === "inspection"
                ? "inspection"
                : "lease";

        document.documentElement.dataset.documentType =
            documentType;

        if (!isInspection()) {

            agreementVersion =
                data.agreement_version ?? 1;

            if (
                !Number.isSafeInteger(agreementVersion) ||
                agreementVersion < 1
            ) {

                throw new Error(
                    "The agreement version could not be verified."
                );
            }
        }

        const label =
            documentLabel();

        // Update document review wording.

        const reviewSection =
            document.querySelector(
                "#signingContent > section.card"
            );

        const reviewTitle =
            reviewSection?.querySelector(
                ".section-heading h2"
            );

        const reviewInstructions =
            reviewSection?.querySelector(
                ".section-heading p"
            );

        if (reviewTitle) {

            reviewTitle.textContent =
                `Review your ${label}`;
        }

        if (reviewInstructions) {

            reviewInstructions.textContent =
                `Read the complete ${label} before signing.`;
        }

        const loadingLabel =
            pdfLoading.querySelector("span");

        if (loadingLabel) {

            loadingLabel.textContent =
                `Loading ${label}…`;
        }

        const pdfErrorHeading =
            pdfError.querySelector("strong");

        if (pdfErrorHeading) {

            pdfErrorHeading.textContent =
                `Unable to display the ${label}.`;
        }

        leasePDFViewer.setAttribute(

            "aria-label",

            `Complete ${label}`
        );

        const signerName =
            data.signer_name ||
            data.tenant_name ||
            (
                signerRole === "landlord"
                    ? "Landlord"
                    : "Signer"
            );

        const status =
            data.status || "pending";

        tenantNameElement.textContent =
            `${signerName}, please review and sign.`;

        requestStatusElement.textContent =
            formatStatus(status);

        loadingCard.classList.add("hidden");
        errorCard.classList.add("hidden");
        signingContent.classList.remove("hidden");

        // Display the agreement version only
        // after the original review labels are set.

        showAgreementVersion();

        // Already signed requests cannot accept
        // another signature.

        if (
            status === "signed" ||
            status === "completed"
        ) {

            showAlreadySigned(signerName);

        } else if (
            status === "waiting_for_tenants"
        ) {

            signingAllowed = false;

            signatureCard.classList.add("hidden");

            tenantNameElement.textContent =
                `${signerName}, waiting for tenant signatures.`;

        } else if (
            status === "pending"
        ) {

            signingAllowed = true;

            signatureCard.classList.remove("hidden");

            requestAnimationFrame(
                resizeCanvas
            );

        } else {

            throw new Error(
                "This signing request is not currently available for signing."
            );
        }

        updateSigningButtons();

        if (!data.pdf_url) {

            showPDFError(
                `The ${label} PDF is not currently available.`
            );

            return;
        }

        currentPDFURL = data.pdf_url;

        await loadCompletePDF(
            currentPDFURL
        );

    } catch (error) {

        if (isSupersededError(error)) {

            showSupersededAgreement();

            return;
        }

        showError(

            error.message ||
            "Unable to load the document."
        );
    }
}


// MARK: - Already Signed

function showAlreadySigned(signerName) {

    signingAllowed = false;
    signingFinished = true;

    signatureCard.classList.add("hidden");
    finalReviewCard.classList.add("hidden");

    testCompletionCard.classList.remove("hidden");

    tenantNameElement.textContent =
        `${signerName}, your signature has already been recorded.`;

    requestStatusElement.textContent =
        "Signed";

    requestStatusElement.classList.add(
        "status-badge-success"
    );

    const heading =
        testCompletionCard.querySelector("h2");

    const description =
        testCompletionCard.querySelector("p");

    const note =
        testCompletionCard.querySelector(".small-note");

    if (heading) {

        heading.textContent =
            "Already signed";
    }

    if (description) {

        description.textContent =
            `Your signature for this ${documentLabel()} has already been recorded.`;
    }

    if (note) {

        note.textContent =
            "No further signature is required for this document version.";
    }
}


// MARK: - Main Error

function showError(message) {

    signingAllowed = false;

    loadingCard.classList.add("hidden");

    signingContent.classList.add("hidden");

    errorMessage.textContent = message;

    errorCard.classList.remove("hidden");

    updateSigningButtons();
}


// MARK: - Format Status

function formatStatus(status) {

    return (status || "pending")

        .replaceAll("_", " ")

        .replace(
            /\b\w/g,
            character => character.toUpperCase()
        );
}


// MARK: - PDF Loading

async function loadCompletePDF(pdfURL) {

    pdfReady = false;

    updateSigningButtons();

    pdfLoading.classList.remove("hidden");
    pdfError.classList.add("hidden");
    pdfToolbar.classList.add("hidden");

    leasePDFViewer.replaceChildren();

    try {

        const loadingTask =
            pdfjsLib.getDocument({

                url: pdfURL
            });

        const pdf =
            await loadingTask.promise;

        if (agreementSuperseded) {

            await pdf.destroy();

            return;
        }

        loadedPDFDocument = pdf;

        pdfPageCount.textContent =
            pdf.numPages === 1
                ? "1 page"
                : `${pdf.numPages} pages`;

        pdfToolbar.classList.remove("hidden");

        await renderAllPDFPages();

    } catch {

        if (!agreementSuperseded) {

            showPDFError(
                `The complete ${documentLabel()} could not be displayed. ` +
                "Please reload the page and try again."
            );
        }
    }
}


// MARK: - Render All PDF Pages

async function renderAllPDFPages() {

    const pdf =
        loadedPDFDocument;

    if (!pdf || agreementSuperseded) {

        return;
    }

    const generation =
        ++pdfRenderGeneration;

    pdfReady = false;

    updateSigningButtons();

    pdfLoading.classList.remove("hidden");

    pdfError.classList.add("hidden");

    pdfToolbar.classList.remove("hidden");

    leasePDFViewer.replaceChildren();

    try {

        const availableWidth =
            Math.max(

                280,

                leasePDFViewer.clientWidth
            );

        for (

            let pageNumber = 1;

            pageNumber <= pdf.numPages;

            pageNumber += 1

        ) {

            if (
                generation !== pdfRenderGeneration ||
                agreementSuperseded
            ) {

                return;
            }

            const page =
                await pdf.getPage(pageNumber);

            if (
                generation !== pdfRenderGeneration ||
                agreementSuperseded
            ) {

                return;
            }

            const baseViewport =
                page.getViewport({ scale: 1 });

            const cssScale =
                availableWidth / baseViewport.width;

            const cssViewport =
                page.getViewport({

                    scale: cssScale
                });

            const pixelRatio =
                Math.min(

                    window.devicePixelRatio || 1,

                    2
                );

            const renderViewport =
                page.getViewport({

                    scale: cssScale * pixelRatio
                });

            // Page wrapper.

            const pageWrapper =
                document.createElement("div");

            pageWrapper.className =
                "pdf-page-wrapper";

            // Page number.

            const pageHeader =
                document.createElement("div");

            pageHeader.className =
                "pdf-page-header";

            pageHeader.textContent =
                `Page ${pageNumber} of ${pdf.numPages}`;

            // Canvas.

            const pageCanvas =
                document.createElement("canvas");

            pageCanvas.className =
                "pdf-page-canvas";

            pageCanvas.width =
                Math.ceil(renderViewport.width);

            pageCanvas.height =
                Math.ceil(renderViewport.height);

            pageCanvas.style.width =
                `${Math.ceil(cssViewport.width)}px`;

            pageCanvas.style.height =
                `${Math.ceil(cssViewport.height)}px`;

            const pageContext =
                pageCanvas.getContext(

                    "2d",

                    { alpha: false }
                );

            pageWrapper.appendChild(pageHeader);

            pageWrapper.appendChild(pageCanvas);

            leasePDFViewer.appendChild(pageWrapper);

            await page.render({

                canvasContext: pageContext,

                viewport: renderViewport

            }).promise;
        }

        // Enable signing only when every PDF page
        // has rendered successfully.

        if (
            generation === pdfRenderGeneration &&
            !agreementSuperseded
        ) {

            pdfReady = true;

            pdfLoading.classList.add("hidden");

            updateSigningButtons();
        }

    } catch {

        if (
            generation === pdfRenderGeneration &&
            !agreementSuperseded
        ) {

            showPDFError(

                `The complete ${documentLabel()} could not be displayed. ` +
                "Please reload the page and try again."
            );
        }
    }
}


// MARK: - PDF Error

function showPDFError(message) {

    pdfReady = false;

    pdfLoading.classList.add("hidden");

    pdfToolbar.classList.add("hidden");

    leasePDFViewer.replaceChildren();

    pdfErrorMessage.textContent = message;

    pdfError.classList.remove("hidden");

    updateSigningButtons();
}


// MARK: - Canvas Setup

function resizeCanvas() {

    const rectangle =
        canvas.getBoundingClientRect();

    const pixelRatio =
        window.devicePixelRatio || 1;

    canvas.width =
        Math.max(

            1,

            Math.round(
                rectangle.width * pixelRatio
            )
        );

    canvas.height =
        Math.max(

            1,

            Math.round(
                rectangle.height * pixelRatio
            )
        );

    context.setTransform(

        pixelRatio,

        0,

        0,

        pixelRatio,

        0,

        0
    );

    configureDrawingContext();
}

function configureDrawingContext() {

    context.lineWidth = 2.4;

    context.lineCap = "round";

    context.lineJoin = "round";

    context.strokeStyle = "#111111";
}


// MARK: - Pointer Location

function pointFromClientCoordinates(
    clientX,
    clientY
) {

    const rectangle =
        canvas.getBoundingClientRect();

    return {

        x: clientX - rectangle.left,

        y: clientY - rectangle.top
    };
}


// MARK: - Signing Availability

function canDrawSignature() {

    return signingAllowed &&
        pdfReady &&
        !signatureAccepted &&
        !isSubmitting &&
        !signingFinished &&
        !agreementSuperseded;
}

function updateSigningButtons() {

    acceptButton.disabled =
        !canDrawSignature() ||
        !hasSignature ||
        !consentCheckbox.checked;

    completeSigningButton.disabled =
        !signingAllowed ||
        !pdfReady ||
        !signatureAccepted ||
        !acceptedSignatureDataURL ||
        !consentCheckbox.checked ||
        isSubmitting ||
        signingFinished ||
        agreementSuperseded;

    replaceButton.disabled =
        !signingAllowed ||
        isSubmitting ||
        signingFinished ||
        agreementSuperseded;

    clearButton.disabled =
        !canDrawSignature();

    consentCheckbox.disabled =
        !signingAllowed ||
        !pdfReady ||
        signatureAccepted ||
        isSubmitting ||
        signingFinished ||
        agreementSuperseded;
}


// MARK: - Draw

function drawToPoint(currentPoint) {

    if (

        !isDrawing ||

        !lastPoint ||

        !canDrawSignature()

    ) {

        return;
    }

    context.beginPath();

    context.moveTo(

        lastPoint.x,

        lastPoint.y
    );

    context.lineTo(

        currentPoint.x,

        currentPoint.y
    );

    context.stroke();

    lastPoint = currentPoint;

    hasSignature = true;

    updateSigningButtons();
}

function finishDrawing() {

    isDrawing = false;

    lastPoint = null;
}


// MARK: - Pointer Events

function beginPointerDrawing(event) {

    if (!canDrawSignature()) {

        return;
    }

    event.preventDefault();

    isDrawing = true;

    lastPoint =
        pointFromClientCoordinates(

            event.clientX,

            event.clientY
        );

    if (canvas.setPointerCapture) {

        canvas.setPointerCapture(
            event.pointerId
        );
    }
}

function continuePointerDrawing(event) {

    if (
        !isDrawing ||
        !canDrawSignature()
    ) {

        return;
    }

    event.preventDefault();

    drawToPoint(

        pointFromClientCoordinates(

            event.clientX,

            event.clientY
        )
    );
}

function endPointerDrawing(event) {

    if (!isDrawing) {

        return;
    }

    event.preventDefault();

    if (

        canvas.hasPointerCapture &&

        canvas.hasPointerCapture(event.pointerId)

    ) {

        canvas.releasePointerCapture(
            event.pointerId
        );
    }

    finishDrawing();
}


// MARK: - Touch Events

function beginTouchDrawing(event) {

    if (!canDrawSignature()) {

        return;
    }

    event.preventDefault();

    const touch =
        event.touches[0];

    if (!touch) {

        return;
    }

    isDrawing = true;

    lastPoint =
        pointFromClientCoordinates(

            touch.clientX,

            touch.clientY
        );
}

function continueTouchDrawing(event) {

    if (
        !isDrawing ||
        !canDrawSignature()
    ) {

        return;
    }

    event.preventDefault();

    const touch =
        event.touches[0];

    if (!touch) {

        return;
    }

    drawToPoint(

        pointFromClientCoordinates(

            touch.clientX,

            touch.clientY
        )
    );
}

function endTouchDrawing(event) {

    event.preventDefault();

    finishDrawing();
}


// MARK: - Signature Actions

function clearCanvas() {

    context.save();

    context.setTransform(
        1, 0, 0, 1, 0, 0
    );

    context.clearRect(

        0,

        0,

        canvas.width,

        canvas.height
    );

    context.restore();
}

function clearSignature() {

    if (!canDrawSignature()) {

        return;
    }

    finishDrawing();

    clearCanvas();

    hasSignature = false;

    signatureMessage.textContent = "";

    updateSigningButtons();
}


// MARK: - Crop Signature

function croppedSignatureDataURL() {

    const pixelRatio =
        window.devicePixelRatio || 1;

    const imageData =
        context.getImageData(

            0,

            0,

            canvas.width,

            canvas.height
        );

    const data =
        imageData.data;

    let minX = canvas.width;
    let minY = canvas.height;

    let maxX = -1;
    let maxY = -1;

    for (
        let y = 0;
        y < canvas.height;
        y += 1
    ) {

        for (
            let x = 0;
            x < canvas.width;
            x += 1
        ) {

            const index =
                (y * canvas.width + x) * 4;

            const alpha =
                data[index + 3];

            if (alpha > 10) {

                minX = Math.min(minX, x);
                minY = Math.min(minY, y);

                maxX = Math.max(maxX, x);
                maxY = Math.max(maxY, y);
            }
        }
    }

    // Do not submit an empty signature image.

    if (
        maxX < minX ||
        maxY < minY
    ) {

        return null;
    }

    const padding =
        Math.round(12 * pixelRatio);

    minX =
        Math.max(0, minX - padding);

    minY =
        Math.max(0, minY - padding);

    maxX =
        Math.min(

            canvas.width - 1,

            maxX + padding
        );

    maxY =
        Math.min(

            canvas.height - 1,

            maxY + padding
        );

    const cropWidth =
        maxX - minX + 1;

    const cropHeight =
        maxY - minY + 1;

    const croppedCanvas =
        document.createElement("canvas");

    croppedCanvas.width = cropWidth;

    croppedCanvas.height = cropHeight;

    const croppedContext =
        croppedCanvas.getContext("2d");

    croppedContext.drawImage(

        canvas,

        minX,

        minY,

        cropWidth,

        cropHeight,

        0,

        0,

        cropWidth,

        cropHeight
    );

    return croppedCanvas.toDataURL(
        "image/png"
    );
}


// MARK: - Accept Signature

function acceptSignature() {

    if (!canDrawSignature()) {

        return;
    }

    if (!hasSignature) {

        signatureMessage.textContent =
            "Draw your signature before continuing.";

        return;
    }

    if (!consentCheckbox.checked) {

        signatureMessage.textContent =
            "Confirm your consent before continuing.";

        return;
    }

    const signature =
        croppedSignatureDataURL();

    if (!signature) {

        signatureMessage.textContent =
            "Draw a valid signature before continuing.";

        return;
    }

    acceptedSignatureDataURL = signature;

    signatureAccepted = true;

    finishDrawing();

    canvas.classList.add("canvas-locked");

    signatureWrapper.classList.add(
        "signature-wrapper-accepted"
    );

    signatureLockedOverlay.classList.remove(
        "hidden"
    );

    clearButton.classList.add("hidden");

    replaceButton.classList.remove("hidden");

    consentRow.classList.add("consent-locked");

    acceptButton.classList.add("hidden");

    signatureMessage.textContent = "";

    requestStatusElement.textContent =
        "Signature Accepted";

    requestStatusElement.classList.add(
        "status-badge-success"
    );

    signedDateText.textContent =
        `Signing date: ${formattedSigningDate()}`;

    finalReviewCard.classList.remove("hidden");

    updateSigningButtons();

    finalReviewCard.scrollIntoView({

        behavior: "smooth",

        block: "center"
    });
}


// MARK: - Replace Signature

function replaceSignature() {

    if (

        !signingAllowed ||

        isSubmitting ||

        signingFinished ||

        agreementSuperseded

    ) {

        return;
    }

    signatureAccepted = false;

    acceptedSignatureDataURL = null;

    canvas.classList.remove("canvas-locked");

    signatureWrapper.classList.remove(
        "signature-wrapper-accepted"
    );

    signatureLockedOverlay.classList.add(
        "hidden"
    );

    clearButton.classList.remove("hidden");

    replaceButton.classList.add("hidden");

    consentRow.classList.remove("consent-locked");

    consentCheckbox.checked = false;

    acceptButton.classList.remove("hidden");

    finalReviewCard.classList.add("hidden");

    testCompletionCard.classList.add("hidden");

    requestStatusElement.textContent =
        "Pending";

    requestStatusElement.classList.remove(
        "status-badge-success"
    );

    finishDrawing();

    clearCanvas();

    hasSignature = false;

    resizeCanvas();

    updateSigningButtons();
}


// MARK: - Signing Date

function formattedSigningDate() {

    return new Intl.DateTimeFormat(

        undefined,

        {

            year: "numeric",

            month: "long",

            day: "numeric",

            hour: "numeric",

            minute: "2-digit"
        }

    ).format(new Date());
}


// MARK: - Complete Signing

async function completeSigning() {

    if (

        !signingAllowed ||

        !pdfReady ||

        !signatureAccepted ||

        !acceptedSignatureDataURL ||

        !consentCheckbox.checked ||

        isSubmitting ||

        signingFinished ||

        agreementSuperseded

    ) {

        return;
    }

    isSubmitting = true;

    updateSigningButtons();

    completeSigningButton.textContent =
        signerRole === "landlord"

            ? (
                isInspection()
                    ? "Completing Inspection…"
                    : "Completing Lease…"
              )

            : "Completing…";

    completionMessage.textContent = "";

    try {

        const response =
            await fetch(

                `${apiBase}/complete-document-signing`,

                {

                    method: "POST",

                    cache: "no-store",

                    referrerPolicy: "no-referrer",

                    headers: {

                        "Content-Type":
                            "application/json"
                    },

                    body: JSON.stringify({

                        token: token,

                        signature_data_url:
                            acceptedSignatureDataURL
                    })
                }
            );

        const data =
            await readAPIResponse(

                response,

                "Unable to complete signing."
            );

        // The backend has confirmed that the
        // signature was recorded successfully.

        signingFinished = true;

        signingAllowed = false;

        acceptedSignatureDataURL = null;

        finishDrawing();

        signatureCard.classList.add("hidden");

        finalReviewCard.classList.add("hidden");

        showSuccessfulCompletion(data);

    } catch (error) {

        if (isSupersededError(error)) {

            showSupersededAgreement();

            return;
        }

        completionMessage.textContent =
            error.message ||
            "The signing result could not be confirmed. " +
            "Check the document status before trying again.";

    } finally {

        isSubmitting = false;

        completeSigningButton.textContent =
            "Complete Signing";

        updateSigningButtons();
    }
}


// MARK: - Completion Screen

function showSuccessfulCompletion(data) {

    testCompletionCard.classList.remove(
        "hidden"
    );

    requestStatusElement.textContent =
        signerRole === "landlord"
            ? "Completed"
            : "Signed";

    requestStatusElement.classList.add(
        "status-badge-success"
    );

    const heading =
        testCompletionCard.querySelector("h2");

    const description =
        testCompletionCard.querySelector("p");

    const note =
        testCompletionCard.querySelector(".small-note");

    const label =
        documentLabel();

    const versionDescription =
        !isInspection() && agreementVersion > 1
            ? `Version ${agreementVersion} of the lease`
            : `The ${label}`;

    if (signerRole === "landlord") {

        if (heading) {

            heading.textContent =
                isInspection()
                    ? "Inspection report fully signed"
                    : "Lease fully signed";
        }

        if (description) {

            description.textContent =
                `${versionDescription} is now fully signed.`;
        }

        if (note) {

            note.textContent =
                `The completed ${label} has been saved securely.`;
        }

        if (
            data.completion_emails_need_attention === true &&
            note
        ) {

            note.textContent +=
                " Some completion emails may require attention.";
        }

    } else {

        if (heading) {

            heading.textContent =
                "Your signature was saved";
        }

        if (description) {

            if (data.all_tenants_signed) {

                description.textContent =
                    "Your signature was saved. All tenants have now signed.";

            } else if (

                typeof data.remaining_tenants === "number" &&

                data.remaining_tenants > 0

            ) {

                description.textContent =
                    data.remaining_tenants === 1

                        ? "Your signature was saved. Waiting for 1 other tenant to sign."

                        : `Your signature was saved. Waiting for ${data.remaining_tenants} other tenants to sign.`;

            } else {

                description.textContent =
                    "Your signature was saved successfully.";
            }
        }

        if (note) {

            note.textContent =
                data.all_tenants_signed

                    ? `The ${label} is ready for landlord signing.`

                    : "No further signature is required from you for this version.";
        }

        if (
            !isInspection() &&
            agreementVersion > 1 &&
            note
        ) {

            note.textContent =
                `Your signature applies to lease Version ${agreementVersion}. ` +
                note.textContent;
        }
    }

    testCompletionCard.scrollIntoView({

        behavior: "smooth",

        block: "center"
    });
}


// MARK: - Event Listeners

// Pointer events are supported by current
// browsers, including iPhone Safari.
//
// Use touch events only as a fallback
// to avoid processing the same stroke twice.

if (window.PointerEvent) {

    canvas.addEventListener(

        "pointerdown",

        beginPointerDrawing
    );

    canvas.addEventListener(

        "pointermove",

        continuePointerDrawing
    );

    canvas.addEventListener(

        "pointerup",

        endPointerDrawing
    );

    canvas.addEventListener(

        "pointercancel",

        endPointerDrawing
    );

    canvas.addEventListener(

        "lostpointercapture",

        finishDrawing
    );

} else {

    canvas.addEventListener(

        "touchstart",

        beginTouchDrawing,

        { passive: false }
    );

    canvas.addEventListener(

        "touchmove",

        continueTouchDrawing,

        { passive: false }
    );

    canvas.addEventListener(

        "touchend",

        endTouchDrawing,

        { passive: false }
    );

    canvas.addEventListener(

        "touchcancel",

        endTouchDrawing,

        { passive: false }
    );
}

canvas.style.touchAction = "none";

clearButton.addEventListener(

    "click",

    clearSignature
);

replaceButton.addEventListener(

    "click",

    replaceSignature
);

consentCheckbox.addEventListener(

    "change",

    updateSigningButtons
);

acceptButton.addEventListener(

    "click",

    acceptSignature
);

completeSigningButton.addEventListener(

    "click",

    completeSigning
);


// MARK: - Window Resize

let lastLayoutWidth =
    window.innerWidth;

window.addEventListener("resize", () => {

    if (agreementSuperseded) {

        return;
    }

    const currentWidth =
        window.innerWidth;

    // Ignore iPhone Safari toolbar
    // height changes while scrolling.

    if (

        Math.abs(
            currentWidth - lastLayoutWidth
        ) < 4

    ) {

        return;
    }

    lastLayoutWidth =
        currentWidth;

    // Preserve an existing signature.

    if (

        !hasSignature &&

        !signatureAccepted &&

        !signingFinished &&

        signingAllowed

    ) {

        resizeCanvas();
    }

    if (loadedPDFDocument) {

        clearTimeout(pdfResizeTimer);

        pdfResizeTimer =
            setTimeout(

                () => {

                    renderAllPDFPages();
                },

                250
            );
    }
});


// MARK: - Start

updateSigningButtons();

if (!token) {

    showError(
        "This signing link does not contain a token."
    );

} else {

    loadSigningRequest();
}
