/* ==========================================================================
   DPWH Itinerary of Travel Generator - Data & Configuration
   Edit lists and Supabase keys here without touching application logic.
   ========================================================================== */

const SUPABASE_CONFIG = {
    url: "sb_publishable_WKzCUS0OYCkL-7H-7w9fbA_0IekmRkC",     // Paste your Supabase Project URL here (e.g. "https://xyz.supabase.co")
    anonKey: "https://lxwwfcgjugpfvpfrsxec.supabase.co"  // Paste your Supabase anon/public key here
};

const ITINERARY_DATA = {
    towns: [
        "Pinamalayan",
        "Gloria",
        "Bansud",
        "Bongabong",
        "Roxas",
        "Mansalay",
        "Bulalacao"
    ],

    defaultFrom: "Roxas",
    defaultTo: "Mansalay",

    modes: {
        permanent: {
            label: "Permanent",
            title: "Permanent Mode",
            subtitle: "3-Tier Signatory Layout (Requestor, Recommender, Approver)",
            bannerClass: "bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl flex items-center justify-between shadow-sm",
            iconClass: "ph-bold ph-calendar-check text-emerald-600 text-lg",
            btnActiveClass: "px-3.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center gap-1.5 bg-emerald-500 text-slate-950 shadow",
            badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
            labelRequestor: '1. Requestor / Traveler ("Very truly yours")',
            labelApprover: '3. Approving Officer ("APPROVED BY:")',
            showRecommender: true,
            docTitle: "ITINERARY OF TRAVEL"
        },
        job_order: {
            label: "Job Order",
            title: "Job Order Mode",
            subtitle: "2-Tier Signatory Layout (Requestor, Approver)",
            bannerClass: "bg-blue-50 border border-blue-200 text-blue-900 px-4 py-3 rounded-xl flex items-center justify-between shadow-sm",
            iconClass: "ph-bold ph-user-gear text-blue-600 text-lg",
            btnActiveClass: "px-3.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center gap-1.5 bg-blue-600 text-white shadow",
            badgeClass: "bg-blue-100 text-blue-800 border-blue-300",
            labelRequestor: '1. Requestor / Traveler ("Very truly yours")',
            labelApprover: '2. Recommending / Approving Officer ("APPROVED BY:")',
            showRecommender: false,
            docTitle: "ITINERARY OF TRAVEL"
        },
        driver: {
            label: "Driver",
            title: "Driver Mode",
            subtitle: "3-Tier Signatory Layout (Requestor, Recommender, Approver)",
            bannerClass: "bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-xl flex items-center justify-between shadow-sm",
            iconClass: "ph-bold ph-steering-wheel text-amber-600 text-lg",
            btnActiveClass: "px-3.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center gap-1.5 bg-amber-500 text-slate-950 shadow",
            badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
            labelRequestor: '1. Requestor / Driver ("Very truly yours")',
            labelApprover: '3. Approving Officer ("APPROVED BY:")',
            showRecommender: true,
            docTitle: "ITINERARY OF TRAVEL"
        }
    },

    requestors: {
        permanent: [
            { name: "Alfredo J. Enriquez, Jr.", title: "Chief, Construction Section" },
            { name: "Oliver Wendell T. Llaet", title: "Engineer II" },
            { name: "Ronald Christian L. Ferrera", title: "Engineer II" },
            { name: "Dinky Jane V. Ibon-Arimado", title: "Engineer II" },
            { name: "Diosdado V. Romey", title: "Engineer II" },
            { name: "Almer C. Fortu", title: "Engineer II" },
            { name: "Maria Patricia Amor F. Faina", title: "Engineer II" },
            { name: "Mary Grace T. Castillo", title: "Engineer II" },
            { name: "Mark Angelo F. Abagat", title: "Engineer II" },
            { name: "Portoso M. Castillo Jr.", title: "Engineer II" },
            { name: "Dannah Cae G. Morales", title: "Engineer II" },
            { name: "Marinelle R. Fetalsana", title: "Engineer II" },
            { name: "Joe-Ed G. Gonzales", title: "Engineer II" },
            { name: "Jomer A. Hernandez", title: "Engineer II" }
        ],
        job_order: [
            { name: "Jhoanna Carla P. Rito", title: "Project Development Officer II", default: true },
            { name: "Abegail Marquez", title: "Project Development Officer II" },
            { name: "Patrisha C. Madrona", title: "Project Development Officer II" },
            { name: "Gilbert S. Aniel", title: "Administrative Aide VI" },
            { name: "Godofredo M. Rubico, Jr.", title: "Administrative Aide VI" },
            { name: "Mary Ruth O. De Guzman", title: "Project Development Officer I" },
            { name: "Richard B. Gadon", title: "Administrative Aide VI" },
            { name: "Charlene Laririt", title: "Administrative Aide VI" },
            { name: "Norman T. Pereda", title: "Project Development Officer II" },
            { name: "Juliet Colangoy", title: "Administrative Aide VI" }
        ],
        driver: [
            { name: "Emilio O. Delin", title: "Administrative Aide I" },
            { name: "Isner Lester F. Sagarang", title: "Administrative Aide I" },
            { name: "John Carlo P. Rito", title: "Administrative Aide I" },
            { name: "Francisco A. De Guzman Jr.", title: "Administrative Aide I" },
            { name: "Niño Paul B. Boo", title: "Administrative Aide I" },
            { name: "Gelbert V. Macaraig", title: "Administrative Aide I" }
        ]
    },

    recommenders: [
        { name: "Emmanuel A. Manalaysay", title: "Assistant District Engineer" },
        { name: "Alfredo J. Enriquez, Jr.", title: "Chief, Construction Section" },
        { name: "Ronald Christian L. Ferrera", title: "Engineer II" },
        { name: "Oliver Wendell T. Llaet", title: "Engineer II" },
        { name: "Marinelle R. Fetalsana", title: "Engineer II" },
        { name: "Portoso M. Castillo, Jr.", title: "Engineer II" },
        { name: "Dannah Cae G. Morales", title: "Engineer II" },
        { name: "Dinky Jane V. Ibon-Arimado", title: "Engineer II" },
        { name: "Almer C. Fortu", title: "Timekeeper", default: true }
    ],

    approvers: [
        { name: "Alfredo J. Enriquez, Jr.", title: "Chief, Construction Section", label: "Alfredo J. Enriquez Jr. - Chief, Construction Section", default: true },
        { name: "Emmanuel A. Manalaysay", title: "Assistant District Engineer" },
        { name: "Annielyn E. Padullo", title: "District Engineer" }
    ]
};
