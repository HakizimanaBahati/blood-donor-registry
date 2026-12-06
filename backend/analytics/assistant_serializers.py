from rest_framework import serializers

from analytics.ai_assistant import contains_personal_identifier


class AssistantMessageSerializer(serializers.Serializer):
    message = serializers.CharField(max_length=500, trim_whitespace=True)

    def validate_message(self, value: str) -> str:
        if contains_personal_identifier(value):
            raise serializers.ValidationError(
                "Remove personal names, email addresses, and phone numbers before continuing."
            )
        return value
