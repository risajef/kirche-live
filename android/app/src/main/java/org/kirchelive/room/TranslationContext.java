package org.kirchelive.room;

final class TranslationContext {
    static final int LIMIT = 1200;
    private String previous = "";

    String remember(String transcript) {
        String context = previous;
        previous = tail(previous.isEmpty() ? transcript : previous + "\n" + transcript);
        return context;
    }

    static String tail(String text) {
        if (text.length() <= LIMIT) return text;
        int start = text.length() - LIMIT;
        if (Character.isLowSurrogate(text.charAt(start))) start++;
        return text.substring(start);
    }
}
