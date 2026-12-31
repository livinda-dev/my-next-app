"use client"
import React, { useState } from "react";
import { faqData } from "@/app/faqs/data";
import Divider from "@/components/divider";
import { motion, AnimatePresence } from "framer-motion";

export default function QuestionSection() {
    const [openIndex, setOpenIndex] = useState<number | null>(null);

  const toggleFaq = (index: number) => {
    setOpenIndex(openIndex === index ? null : index);
  };
    return(
        <div className="space-y-4 sm:space-y-6 md:space-y-8">
          {faqData.map((faq, index) => (
            <div key={index}>
              <div className="border border-gray-200 bg-white rounded-lg py-4 sm:py-6 md:py-7 px-4 sm:px-6 lg:px-10">
                <button
                  className="w-full flex justify-between items-center cursor-pointer gap-3 sm:gap-4"
                  onClick={() => toggleFaq(index)}
                >
                  <p className="text-sm sm:text-lg md:text-xl font-tamdan-regular text-left break-words">
                    {faq.question}
                  </p>
                  <img
                    src="/icons/arrowDown.png"
                    alt="arrow"
                    className={`w-4 h-4 sm:w-5 sm:h-5 object-contain transform transition-transform flex-shrink-0 ${
                      openIndex === index ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <AnimatePresence>
                  {openIndex === index && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3 }}
                      className="overflow-hidden"
                    >
                      <Divider/>
                      <p className="text-sm sm:text-base md:text-lg mt-4 leading-relaxed break-words">{faq.answer}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          ))}
        </div>
    )
}