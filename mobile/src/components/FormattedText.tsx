import React from "react";
import { StyleProp, StyleSheet, Text, TextStyle, View } from "react-native";
import { boldFamily, spacing } from "../theme";

/* Tiny formatter for assistant replies: line breaks, **bold**, bullet/numbered lists, # headings. */

type Block =
  | { type: "p"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[]; numbers: string[] }
  | { type: "h"; text: string };

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);

    if (!line.trim()) {
      blocks.push({ type: "p", lines: [] }); // paragraph break
    } else if (bullet) {
      if (last?.type === "ul") last.items.push(bullet[1]);
      else blocks.push({ type: "ul", items: [bullet[1]] });
    } else if (numbered) {
      // Keep the model's own numbers: lists separated by blank lines would otherwise restart at 1.
      if (last?.type === "ol") {
        last.items.push(numbered[2]);
        last.numbers.push(numbered[1]);
      } else blocks.push({ type: "ol", items: [numbered[2]], numbers: [numbered[1]] });
    } else if (heading) {
      blocks.push({ type: "h", text: heading[1] });
    } else if (last?.type === "p") {
      last.lines.push(line);
    } else {
      blocks.push({ type: "p", lines: [line] });
    }
  }
  return blocks.filter((b) => b.type !== "p" || b.lines.length > 0);
}

function Inline({ text }: { text: string }) {
  // Odd indexes are the **bold** parts.
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
        i % 2 === 1 ? (
          <Text key={i} style={styles.bold}>
            {part}
          </Text>
        ) : (
          part
        )
      )}
    </>
  );
}

export default function FormattedText({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
  return (
    <View style={styles.container}>
      {parseBlocks(text).map((block, i) => {
        if (block.type === "h") {
          return (
            <Text key={i} style={[style, styles.bold]}>
              <Inline text={block.text} />
            </Text>
          );
        }
        if (block.type === "ul" || block.type === "ol") {
          return (
            <View key={i} style={styles.list}>
              {block.items.map((item, j) => (
                <View key={j} style={styles.listItem}>
                  <Text style={[style, styles.marker]}>{block.type === "ul" ? "•" : `${block.numbers[j]}.`}</Text>
                  <Text style={[style, styles.listText]}>
                    <Inline text={item} />
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        return (
          <Text key={i} style={style}>
            {block.lines.map((line, j) => (
              <React.Fragment key={j}>
                {j > 0 && "\n"}
                <Inline text={line} />
              </React.Fragment>
            ))}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  bold: { fontFamily: boldFamily },
  list: { gap: spacing.xs },
  listItem: { flexDirection: "row" },
  marker: { minWidth: spacing.md + spacing.xs },
  listText: { flex: 1 },
});
