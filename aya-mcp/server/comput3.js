/**
 * Comput3 GPU Service
 * 
 * This module provides a wrapper around the Comput3 GPU API for AI processing.
 * It handles natural language processing, intent extraction, and option presentation.
 */
const axios = require('axios');
require('dotenv').config();

class Comput3 {
  constructor(apiKey = process.env.OPENAI_API_KEY) {
    this.apiKey = apiKey;
    this.apiUrl = process.env.OPENAI_API_URL || 'https://api.comput3.ai/v1';
    this.model = process.env.LARGE_OPENAI_MODEL || 'llama3:70b';
  }

  /**
   * Parse a user prompt to extract intent and details
   * @param {string} prompt - The user's natural language input
   * @returns {Object} Extracted intent and details
   */
  async parsePrompt(prompt) {
    try {
      const response = await this.callApi('parse_prompt', {
        prompt: prompt,
        detail_level: 'high'
      });

      return response.intent;
    } catch (error) {
      console.error('Error parsing prompt:', error);
      throw new Error('Failed to understand your request. Please try again with more details.');
    }
  }

  /**
   * Present options to the user and get their selection
   * @param {Array} options - List of options to present
   * @param {Object} userDetails - User preferences and details
   * @returns {Object} The selected option
   */
  async presentOptions(options, userDetails) {
    try {
      // Format options for presentation
      const formattedOptions = options.map((option, index) => {
        return `Option ${index + 1}: ${JSON.stringify(option, null, 2)}`;
      }).join('\n\n');

      // Use AI to rank options based on user preferences
      const response = await this.callApi('rank_options', {
        options: formattedOptions,
        preferences: userDetails.preferences || {},
        history: userDetails.history || []
      });

      // Return the top-ranked option
      const selectedIndex = response.ranked_indices[0];
      return options[selectedIndex];
    } catch (error) {
      console.error('Error presenting options:', error);
      throw new Error('Failed to process options. Please try again or select manually.');
    }
  }

  /**
   * Generate a natural language response to the user
   * @param {Object} data - Data to include in the response
   * @param {string} context - Context of the interaction
   * @returns {string} Natural language response
   */
  async generateResponse(data, context) {
    try {
      const response = await this.callApi('generate_response', {
        data: data,
        context: context
      });

      return response.message;
    } catch (error) {
      console.error('Error generating response:', error);
      return 'I processed your request, but couldn\'t generate a natural response.';
    }
  }

  /**
   * Make a call to the Comput3 API
   * @param {string} endpoint - API endpoint to call
   * @param {Object} data - Data to send in the request
   * @returns {Object} API response
   * @private
   */
  async callApi(endpoint, data) {
    try {
      const response = await axios.post(`${this.apiUrl}/${endpoint}`, {
        model: this.model,
        ...data
      }, {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        }
      });

      return response.data;
    } catch (error) {
      console.error(`Comput3 API error (${endpoint}):`, error.response?.data || error.message);
      throw new Error('AI processing error. Please try again later.');
    }
  }

  /**
   * Check the health of the Comput3 service
   * @returns {boolean} Whether the service is healthy
   */
  async checkHealth() {
    try {
      const response = await axios.get(`${this.apiUrl}/health`, {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`
        }
      });

      return response.status === 200;
    } catch (error) {
      console.error('Comput3 health check failed:', error.message);
      return false;
    }
  }
}

module.exports = Comput3;
