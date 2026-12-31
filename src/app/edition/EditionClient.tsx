"use client";
import React, { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { decodeJwtPayload } from "@/lib/auth";
import NewsModal from "@/components/NewsModal";
import Divider from "@/components/divider";

/* ================= TYPES ================= */

type Article = {
  url: string;
  summary: string;
  source_name: string;
  article_title: string;
  image?: string | null;
  image_url?: string | null;
};

type NewsTopic = {
  section_title: string;
  section_summary: string;
  articles: Article[];
};

type NewsHeader = {
  delivery_date: string;
  topics_covered: string[];
  intro_paragraph: string;
};

// Raw shape returned by the API (news_json is a JSON string)
type NewsletterRaw = {
  id: string;
  news_json: string;
};

// Parsed shape used in the component
type Newsletter = {
  id: string;
  news_json: {
    newsHeader: NewsHeader;
    newsTopics: NewsTopic[];
  };
};

/* ================= COMPONENT ================= */

export default function EditionPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [idToken, setIdToken] = useState<string | null>(null);
  const [newsletters, setNewsletters] = useState<Newsletter[]>([]);
  const [loading, setLoading] = useState(true);

  const [page, setPage] = useState(1);
  const [limit] = useState(5);
  const [totalPages, setTotalPages] = useState(0);

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [selectedTopic, setSelectedTopic] = useState<NewsTopic | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  /* ================= MODAL ================= */

  const openModal = (topic: NewsTopic) => {
    setSelectedTopic(topic);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setSelectedTopic(null);
    setIsModalOpen(false);
  };

  /* ================= FETCH ================= */

  const fetchNews = async () => {
    if (!idToken) return;

    try {
      setLoading(true);

      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });

      if (startDate) params.append("startDate", startDate);
      if (endDate) params.append("endDate", endDate);

      const res = await fetch(`/api/news?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      const json = await res.json();

      if (json.ok) {
        // Parse the news_json string into an object for each newsletter
        const parsed: Newsletter[] = (json.newsletters as NewsletterRaw[]).map(
          (n) => ({
            ...n,
            news_json:
              typeof n.news_json === "string"
                ? JSON.parse(n.news_json)
                : n.news_json,
          })
        );
        setNewsletters(parsed);
        setTotalPages(json.totalPages);
      } else {
        setNewsletters([]);
      }
    } catch (e) {
      console.error(e);
      setNewsletters([]);
    } finally {
      setLoading(false);
    }
  };

  /* ================= EFFECTS ================= */

  useEffect(() => {
    fetchNews();
  }, [idToken, page, startDate, endDate]);

  useEffect(() => {
    setPage(1);
  }, [startDate, endDate]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("session");
      if (!raw) {
        router.replace("/");
        return;
      }

      const session = JSON.parse(raw) as { id_token?: string };
      if (!session.id_token) {
        router.replace("/");
        return;
      }

      setIdToken(session.id_token);
      decodeJwtPayload(session.id_token);
    } catch {
      router.replace("/");
    }
  }, [router]);


  /* ================= UI ================= */

  return (
    <div className="px-4 sm:px-6 md:px-12 lg:px-[120px] py-4 sm:py-8">
      <div className="flex flex-col lg:flex-row lg:justify-between lg:items-end gap-4 sm:gap-6 mb-6 sm:mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#00355A]">
          Your News Editions
        </h1>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:items-end gap-3 w-full lg:w-auto">
          <div className="w-full lg:w-auto">
            <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full border border-gray-300 bg-white rounded-md px-3 py-2 text-sm"
            />
          </div>

          <div className="w-full lg:w-auto">
            <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-1">
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full border border-gray-300 bg-white rounded-md px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-end">
            <button
              onClick={() => {
                setStartDate("");
                setEndDate("");
              }}
              className="w-full sm:w-auto bg-gray-200 hover:bg-gray-300 px-4 py-2 rounded-md text-sm font-medium cursor-pointer transition"
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <p className="text-center text-gray-500 py-10">Loading...</p>
      ) : newsletters.length > 0 ? (
        <div className="space-y-8 sm:space-y-12">
          {newsletters.map((newsletter, index) => (
            <React.Fragment key={newsletter.id}>
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold mb-4 text-[#00355A]">
                  Edition for: {newsletter?.news_json?.newsHeader?.delivery_date}
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {newsletter?.news_json?.newsTopics?.map((topic, i) => (
                    <div
                      key={i}
                      onClick={() => openModal(topic)}
                      className="bg-white border border-gray-200 p-4 sm:p-6 rounded-xl shadow-sm hover:shadow-md transition cursor-pointer"
                    >
                      <h3 className="font-bold text-lg sm:text-xl mb-2 text-[#00355A] break-words">
                        {topic.section_title}
                      </h3>
                      <p className="text-sm sm:text-base text-gray-700 leading-relaxed break-words">
                        {topic.section_summary.slice(0, 150)}...
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {index < newsletters.length - 1 && <Divider />}
            </React.Fragment>
          ))}
        </div>
      ) : (
        <p className="text-center text-gray-500 py-10">
          No editions found.
        </p>
      )}

      {!loading && totalPages > 1 && (
        <div className="flex flex-wrap justify-center items-center gap-3 sm:gap-4 mt-8 sm:mt-12">
          <button
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
            className="px-4 py-2 border border-gray-300 bg-white hover:bg-gray-50 rounded-lg text-sm font-medium disabled:opacity-50 cursor-pointer"
          >
            Previous
          </button>

          <span className="text-sm text-gray-600">
            Page {page} of {totalPages}
          </span>

          <button
            disabled={page === totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="px-4 py-2 border border-gray-300 bg-white hover:bg-gray-50 rounded-lg text-sm font-medium disabled:opacity-50 cursor-pointer"
          >
            Next
          </button>
        </div>
      )}

      {isModalOpen && (
        <NewsModal topic={selectedTopic} onClose={closeModal} />
      )}
    </div>
  );
}
