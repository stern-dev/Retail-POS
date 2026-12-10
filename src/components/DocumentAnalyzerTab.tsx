import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  DOCUMENT_FOCUS_OPTIONS,
  DOCUMENT_UPLOAD_MAX_BYTES,
  DocumentAnalysisResult,
  DocumentFocusPreset,
  DocumentQaTurn,
  INLINE_DATA_MAX_BYTES,
  MAX_QUESTION_CHARS,
  SUPPORTED_DOCUMENT_ACCEPT,
  SupportedDocumentMeta,
  formatFileBytes,
  resolveSupportedDocumentMeta,
} from '../lib/documentAnalysis';
import {
  analyzeDocumentFile,
  askDocumentFileQuestion,
  encodeFileToBase64,
} from '../services/documentAnalysisService';
import { Store } from '../types/pos';

interface DocumentAnalyzerTabProps {
  store: Store;
  isOnline: boolean;
}

interface SelectedDocumentState {
  file: File;
  meta: SupportedDocumentMeta;
  dataBase64: string;
}

export function DocumentAnalyzerTab({ store, isOnline }: DocumentAnalyzerTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<SelectedDocumentState | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [focusPreset, setFocusPreset] = useState<DocumentFocusPreset>('sales_report');
  const [initialQuestion, setInitialQuestion] = useState('');
  const [readingFile, setReadingFile] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<DocumentAnalysisResult | null>(null);
  const [qaTurns, setQaTurns] = useState<DocumentQaTurn[]>([]);
  const [questionDraft, setQuestionDraft] = useState('');

  const activeFocusOption =
    DOCUMENT_FOCUS_OPTIONS.find((opt) => opt.id === focusPreset) ?? DOCUMENT_FOCUS_OPTIONS[0];

  const handleSelectFile = async (file: File | null) => {
    if (!file) return;
    setError(null);

    const meta = resolveSupportedDocumentMeta(file.name, file.type);
    if (!meta) {
      setError(
        'Unsupported file format. Please choose a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) file.',
      );
      return;
    }

    if (file.size <= 0) {
      setError('The selected file is empty.');
      return;
    }

    if (file.size > DOCUMENT_UPLOAD_MAX_BYTES) {
      setError(
        `File is ${formatFileBytes(file.size)}, which exceeds the 40 MB maximum limit.`,
      );
      return;
    }

    setReadingFile(true);
    try {
      const dataBase64 = await encodeFileToBase64(file);
      setSelectedDoc({ file, meta, dataBase64 });
      setAnalysis(null);
      setQaTurns([]);
      setQuestionDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read the selected file.');
    } finally {
      setReadingFile(false);
    }
  };

  const handleClearFile = () => {
    setSelectedDoc(null);
    setAnalysis(null);
    setQaTurns([]);
    setQuestionDraft('');
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyze = async () => {
    if (!selectedDoc || !isOnline || analyzing) return;
    setAnalyzing(true);
    setError(null);

    const cleanInitialQuestion = initialQuestion.trim();
    try {
      const result = await analyzeDocumentFile({
        storeId: store.id,
        fileName: selectedDoc.file.name,
        meta: selectedDoc.meta,
        dataBase64: selectedDoc.dataBase64,
        focusPreset,
        initialQuestion: cleanInitialQuestion || undefined,
      });
      setAnalysis(result);
      if (cleanInitialQuestion && result.initialAnswer) {
        setQaTurns([
          { role: 'user', text: cleanInitialQuestion },
          { role: 'assistant', text: result.initialAnswer },
        ]);
      } else {
        setQaTurns([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze document right now.');
    } finally {
      setAnalyzing(false);
    }
  };

  const submitQuestion = async (rawQuestion: string) => {
    const cleanQuestion = rawQuestion.trim();
    if (!selectedDoc || !cleanQuestion || !isOnline || asking) return;

    setAsking(true);
    setError(null);
    try {
      const res = await askDocumentFileQuestion({
        storeId: store.id,
        fileName: selectedDoc.file.name,
        meta: selectedDoc.meta,
        dataBase64: selectedDoc.dataBase64,
        question: cleanQuestion,
        history: qaTurns,
      });
      setQaTurns((prev) => [
        ...prev,
        { role: 'user', text: cleanQuestion },
        { role: 'assistant', text: res.answer },
      ]);
      setQuestionDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to answer question right now.');
    } finally {
      setAsking(false);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const droppedFile = e.dataTransfer.files?.[0] ?? null;
    void handleSelectFile(droppedFile);
  };

  return (
    <div data-testid="document-analyzer-tab" className="space-y-6">
      <section
        aria-labelledby="document-analyzer-heading"
        className="p-5 rounded-xl glass-panel border space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="document-analyzer-heading" className="text-base font-semibold text-[#F1F5F9]">
              Document &amp; File Analyzer
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Analyze sales spreadsheets, PDF reports, Word briefs, and PowerPoint decks · Read-only
              insights for owners and managers
            </p>
          </div>
          {!isOnline && (
            <span className="text-xs text-amber-300">
              Offline · Reconnect to analyze documents
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* File Dropzone & Selected File Card */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`lg:col-span-5 p-5 rounded-xl glass-inset border border-dashed transition-colors flex flex-col justify-between gap-4 ${
              dragActive
                ? 'border-amber-400/80 bg-amber-500/[0.06]'
                : 'border-white/[0.16]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={SUPPORTED_DOCUMENT_ACCEPT}
              aria-label="Upload document file"
              data-testid="doc-analyzer-file-input"
              onChange={(e) => void handleSelectFile(e.target.files?.[0] ?? null)}
              className="sr-only"
            />

            {!selectedDoc ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-4 space-y-3">
                <div className="w-10 h-10 rounded-lg glass-surface border flex items-center justify-center text-amber-400">
                  <UploadCloud className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-xs font-medium text-[#F1F5F9]">
                    Drop a sales report, spreadsheet, or presentation
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">
                    PDF, Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) · Max 40 MB
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={readingFile || analyzing}
                  className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {readingFile ? 'Reading file...' : 'Choose File'}
                </button>
              </div>
            ) : (
              <div className="flex-1 flex flex-col justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg glass-surface border flex items-center justify-center text-amber-400 shrink-0">
                    {selectedDoc.meta.extension === 'xlsx' ? (
                      <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <FileText className="w-4 h-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      data-testid="doc-analyzer-selected-name"
                      className="text-xs font-semibold text-[#F1F5F9] truncate"
                    >
                      {selectedDoc.file.name}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-1">
                      {selectedDoc.meta.label}
                      <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                        ·
                      </span>
                      {formatFileBytes(selectedDoc.file.size)}
                      <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                        ·
                      </span>
                      {selectedDoc.file.size <= INLINE_DATA_MAX_BYTES
                        ? 'Direct upload'
                        : 'Large-file pipeline'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={readingFile || analyzing}
                    className="px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Replace File
                  </button>
                  <button
                    type="button"
                    onClick={handleClearFile}
                    disabled={analyzing || asking}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-red-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Analysis Preset & Prompt Controls */}
          <div className="lg:col-span-7 p-5 rounded-xl glass-inset border flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-[#CBD5E1]">Analysis Focus</p>
                <div
                  role="group"
                  aria-label="Document analysis focus"
                  className="mt-2 flex flex-wrap items-center gap-1.5"
                >
                  {DOCUMENT_FOCUS_OPTIONS.map((opt) => {
                    const isActive = focusPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFocusPreset(opt.id)}
                        aria-pressed={isActive}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-[#242936] text-amber-300 border border-amber-500/40'
                            : 'glass-surface border text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1.5">{activeFocusOption.hint}</p>
              </div>

              <div>
                <label
                  htmlFor="doc-initial-question"
                  className="block text-xs font-medium text-[#CBD5E1]"
                >
                  Optional Initial Question
                </label>
                <input
                  id="doc-initial-question"
                  type="text"
                  value={initialQuestion}
                  maxLength={MAX_QUESTION_CHARS}
                  onChange={(e) => setInitialQuestion(e.target.value)}
                  placeholder="e.g. Which category drove the highest margin growth?"
                  className="mt-1.5 w-full px-3 py-2 rounded-lg glass-surface border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
              <p className="text-[11px] text-[#64748B]">
                Grounded read-only analysis · Catalog &amp; PO records remain unchanged
              </p>
              <button
                type="button"
                data-testid="doc-analyze-submit"
                onClick={() => void handleAnalyze()}
                disabled={!selectedDoc || !isOnline || readingFile || analyzing}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                {analyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                {analyzing ? 'Analyzing Document...' : analysis ? 'Re-Analyze Document' : 'Analyze Document'}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            data-testid="doc-analyzer-error"
            className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {analyzing && (
          <div
            data-testid="doc-analyzer-skeleton"
            className="p-5 rounded-xl glass-inset border space-y-4 animate-pulse"
            aria-label="Analyzing document"
          >
            <div className="h-4 w-56 rounded bg-white/[0.08]" />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="h-16 rounded-lg bg-white/[0.06]" />
              <div className="h-16 rounded-lg bg-white/[0.06]" />
              <div className="h-16 rounded-lg bg-white/[0.06]" />
            </div>
            <div className="space-y-2">
              <div className="h-3 w-full rounded bg-white/[0.06]" />
              <div className="h-3 w-5/6 rounded bg-white/[0.06]" />
              <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
            </div>
          </div>
        )}
      </section>

      {analysis && !analyzing && (
        <section
          data-testid="document-analysis-results"
          aria-labelledby="doc-results-heading"
          className="p-5 rounded-xl glass-panel border space-y-6"
        >
          {/* Result Header */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-white/[0.08]">
            <div>
              <h3 id="doc-results-heading" className="text-base font-semibold text-[#F1F5F9]">
                {analysis.documentTitle}
              </h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {analysis.documentKind}
                <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                  ·
                </span>
                {analysis.transportMode === 'files_api' ? 'Large-file upload' : 'Direct upload'}
                <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                  ·
                </span>
                Read-only extraction
              </p>
            </div>
          </div>

          {/* Key Metrics Grid */}
          {analysis.keyMetrics.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-[#CBD5E1]">Key Metrics Extracted</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {analysis.keyMetrics.map((metric, idx) => (
                  <div
                    key={`${metric.label}-${idx}`}
                    className="p-3.5 rounded-xl glass-inset border space-y-1"
                  >
                    <p className="text-[11px] text-[#94A3B8] truncate">{metric.label}</p>
                    <p className="text-lg font-mono font-semibold tabular-nums text-amber-300">
                      {metric.value}
                    </p>
                    {metric.context && (
                      <p className="text-[11px] text-[#64748B] leading-snug">{metric.context}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Executive Summary & Action Items */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div
              className={`${
                analysis.actionItems.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
              } p-4 rounded-xl glass-inset border space-y-2.5`}
            >
              <h4 className="text-xs font-semibold text-[#F1F5F9]">Executive Summary</h4>
              {analysis.executiveSummary.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No summary points were extracted for this document.
                </p>
              ) : (
                <ul className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed list-disc pl-4">
                  {analysis.executiveSummary.map((point, idx) => (
                    <li key={idx}>{point}</li>
                  ))}
                </ul>
              )}
            </div>

            {analysis.actionItems.length > 0 && (
              <div className="lg:col-span-5 p-4 rounded-xl glass-inset border space-y-2.5">
                <h4 className="text-xs font-semibold text-[#F1F5F9]">Management Takeaways</h4>
                <ul className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed list-disc pl-4">
                  {analysis.actionItems.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Extracted Structured Tables */}
          {analysis.extractedTables.length > 0 && (
            <div className="space-y-4">
              <h4 className="text-xs font-semibold text-[#CBD5E1]">Extracted Structured Tables</h4>
              {analysis.extractedTables.map((table, tIdx) => (
                <div
                  key={`${table.title}-${tIdx}`}
                  className="glass-inset border rounded-xl overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-xs font-semibold text-[#F1F5F9]">{table.title}</h5>
                    <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {table.rows.length} row{table.rows.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                          {table.columns.map((col, cIdx) => (
                            <th key={cIdx} className="py-2.5 px-4 font-medium whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {table.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-white/[0.02]">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="py-2.5 px-4 text-[#CBD5E1] font-mono tabular-nums"
                              >
                                {cell || '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {table.summaryNote && (
                    <p className="px-4 py-2.5 border-t border-white/[0.08] text-[11px] text-[#94A3B8]">
                      {table.summaryNote}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Grounded Document Q&A */}
          <div className="p-4 rounded-xl glass-inset border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-sage-400" aria-hidden="true" />
                <h4 className="text-xs font-semibold text-[#F1F5F9]">
                  Ask Follow-Up Questions
                </h4>
              </div>
              <span className="text-[11px] text-[#64748B]">
                Answers are grounded in {selectedDoc?.file.name}
              </span>
            </div>

            {analysis.suggestedQuestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {analysis.suggestedQuestions.map((suggested, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => void submitQuestion(suggested)}
                    disabled={!isOnline || asking || !selectedDoc}
                    className="px-3 py-1.5 rounded-lg glass-surface border text-[11px] text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-sage-500/50 disabled:opacity-40 cursor-pointer text-left"
                  >
                    {suggested}
                  </button>
                ))}
              </div>
            )}

            {qaTurns.length > 0 && (
              <div data-testid="doc-qa-thread" className="space-y-3 pt-1">
                {qaTurns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-lg border text-xs leading-relaxed ${
                      turn.role === 'user'
                        ? 'bg-[#171B23]/70 border-white/[0.08] text-[#F1F5F9]'
                        : 'bg-[#090B0E]/60 border-sage-500/25 text-[#CBD5E1]'
                    }`}
                  >
                    <p className="text-[11px] font-medium text-[#94A3B8] mb-1">
                      {turn.role === 'user' ? 'You' : 'Document Analyst'}
                    </p>
                    <p className="whitespace-pre-line">{turn.text}</p>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(questionDraft);
              }}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <input
                type="text"
                value={questionDraft}
                maxLength={MAX_QUESTION_CHARS}
                onChange={(e) => setQuestionDraft(e.target.value)}
                placeholder="Ask about specific totals, rows, dates, or slides in this file..."
                aria-label="Ask a follow-up question about the uploaded file"
                className="flex-1 px-3 py-2 rounded-lg glass-surface border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-sage-500"
              />
              <button
                type="submit"
                disabled={!questionDraft.trim() || !selectedDoc || !isOnline || asking}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                {asking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {asking ? 'Answering...' : 'Ask'}
              </button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
